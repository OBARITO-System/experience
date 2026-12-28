jest.mock('~/server/middleware', () => ({
  requireJwtAuth: (_req, _res, next) => next(),
}));

const {
  authorizeInference,
  buildRun,
  readEvents,
  readRequest,
  recoverRun,
  validResult,
} = require('./inference');

const config = {
  origin: 'https://experience.obarito.test',
  gateway: {
    modelId: 'obarito-primary',
    modelDigest: `sha256:${'a'.repeat(64)}`,
    maxContextChars: 1000,
    maxOutputTokens: 4096,
    maxInputTokens: 16000,
    maxCostMinorUnits: 0,
    maxStreamBytes: 1_000_000,
    timeoutMs: 300000,
  },
  platform: {
    grantsUrl: 'https://platform.obarito.test/v1/inference/grants',
    timeoutMs: 5000,
  },
};

describe('OBARITO inference adapter', () => {
  it('accepts only the approved model and bounds context and output', () => {
    expect(
      readRequest(
        {
          model: 'obarito-primary',
          messages: [{ role: 'user', content: 'hello' }],
          max_tokens: 999999,
          stream: true,
        },
        config,
      ),
    ).toEqual({
      history: '',
      text: 'hello',
      maxOutputTokens: 4096,
      stream: true,
    });
    expect(() =>
      readRequest({ model: 'other', messages: [{ role: 'user', content: 'hello' }] }, config),
    ).toThrow();
  });

  it('builds the exact implemented Intelligence request from Platform actor data', () => {
    const run = buildRun({
      actor: {
        identityId: 'identity-1',
        tenantId: 'tenant-1',
        scopes: ['inference:answer'],
      },
      config,
      request: { text: 'hello', maxOutputTokens: 512 },
      language: 'en-US,en;q=0.9',
    });
    expect(run).toMatchObject({
      schemaVersion: '1.0.0',
      role: 'generation',
      purpose: 'answer',
      actor: {
        subjectId: 'identity-1',
        tenantId: 'tenant-1',
        scopes: ['inference:answer'],
      },
      locale: 'en-US',
      input: { text: 'hello', evidence: [] },
      requiresEvidence: false,
      budget: {
        maxInputTokens: 16000,
        maxOutputTokens: 512,
        maxCostMinorUnits: 0,
        outputTokenEstimate: 512,
      },
    });
  });

  it('transports bounded inline attachments without treating them as text history', () => {
    const request = readRequest(
      {
        model: 'obarito-primary',
        messages: [
          {
            role: 'user',
            content: [
              { type: 'text', text: 'Read this image' },
              {
                type: 'image_url',
                image_url: { url: 'data:image/png;base64,aW1hZ2U=', detail: 'low' },
              },
            ],
          },
        ],
      },
      config,
    );
    expect(request).toMatchObject({
      text: 'Read this image',
      history: '',
      attachments: [
        {
          messageIndex: 0,
          role: 'user',
          type: 'image_url',
          image_url: { url: 'data:image/png;base64,aW1hZ2U=', detail: 'low' },
        },
      ],
    });
    expect(
      buildRun({
        actor: {
          identityId: 'identity-1',
          tenantId: 'tenant-1',
          scopes: ['inference:answer'],
        },
        config,
        request,
        language: 'en',
      }).input.attachments,
    ).toEqual(request.attachments);
    expect(() =>
      readRequest(
        {
          model: 'obarito-primary',
          messages: [
            {
              role: 'user',
              content: [
                { type: 'text', text: 'unsafe URL' },
                { type: 'image_url', image_url: { url: 'https://private.test/image.png' } },
              ],
            },
          ],
        },
        config,
      ),
    ).toThrow();
  });

  it('creates and immediately verifies an actor, tenant and cookie-bound Platform grant', async () => {
    const grant = {
      id: 'grant-1',
      actorId: 'identity-1',
      tenantId: 'tenant-1',
      sessionId: 'session-1',
      audience: 'experience',
      scope: 'inference:answer',
    };
    const fetcher = jest
      .fn()
      .mockResolvedValueOnce({ ok: true, status: 201, json: async () => grant })
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({
          permitted: true,
          grantId: grant.id,
          actorId: grant.actorId,
          tenantId: grant.tenantId,
          sessionId: grant.sessionId,
          audience: grant.audience,
          scope: grant.scope,
        }),
      });
    const authorization = await authorizeInference({
      actor: {
        identityId: 'identity-1',
        tenantId: 'tenant-1',
        scopes: ['inference:answer'],
      },
      config,
      fetcher,
      req: { headers: { cookie: 'obarito_session=opaque' } },
    });
    expect(authorization.permitted).toBe(true);
    expect(fetcher).toHaveBeenNthCalledWith(
      1,
      config.platform.grantsUrl,
      expect.objectContaining({
        headers: expect.objectContaining({
          cookie: 'obarito_session=opaque',
          origin: config.origin,
        }),
        body: JSON.stringify({
          audience: 'experience',
          scope: 'inference:answer',
          expiresInSeconds: 60,
        }),
      }),
    );
    expect(fetcher).toHaveBeenNthCalledWith(
      2,
      `${config.platform.grantsUrl}/grant-1/verify`,
      expect.objectContaining({ method: 'POST' }),
    );
  });

  it('denies inference without an explicit server-derived scope', async () => {
    const fetcher = jest.fn();
    await expect(
      authorizeInference({
        actor: { identityId: 'identity-1', tenantId: 'tenant-1', scopes: [] },
        config,
        fetcher,
        req: { headers: { cookie: 'obarito_session=opaque' } },
      }),
    ).resolves.toEqual({
      permitted: false,
      status: 503,
      code: 'INFERENCE_SCOPE_UNAVAILABLE',
    });
    expect(fetcher).not.toHaveBeenCalled();
  });

  it('revokes a grant when immediate verification is denied', async () => {
    const fetcher = jest
      .fn()
      .mockResolvedValueOnce({
        ok: true,
        status: 201,
        json: async () => ({
          id: 'grant-1',
          actorId: 'identity-1',
          tenantId: 'tenant-1',
          sessionId: 'session-1',
          audience: 'experience',
          scope: 'inference:answer',
        }),
      })
      .mockResolvedValueOnce({ ok: false, status: 403, json: async () => ({}) })
      .mockResolvedValueOnce({ ok: true, status: 204 });
    const authorization = await authorizeInference({
      actor: {
        identityId: 'identity-1',
        tenantId: 'tenant-1',
        scopes: ['inference:answer'],
      },
      config,
      fetcher,
      req: { headers: { cookie: 'obarito_session=opaque' } },
    });
    expect(authorization).toMatchObject({ permitted: false, status: 403 });
    expect(fetcher).toHaveBeenNthCalledWith(
      3,
      `${config.platform.grantsUrl}/grant-1`,
      expect.objectContaining({ method: 'DELETE' }),
    );
  });

  it('keeps inference unavailable without a server-derived scope', () => {
    expect(
      buildRun({
        actor: { identityId: 'identity-1', tenantId: 'tenant-1' },
        config,
        request: { text: 'hello', maxOutputTokens: 512 },
        language: 'en',
      }),
    ).toBeUndefined();
  });

  it('maps citations, validates approved actions, and rejects mismatched run identities', () => {
    const base = {
      schemaVersion: '1.0.0',
      runId: 'run-1',
      status: 'completed',
      model: {
        manifestId: 'obarito-primary',
        digest: `sha256:${'a'.repeat(64)}`,
        version: '1',
        kind: 'generation',
        evaluationStatus: 'evaluated',
      },
      proposal: {
        kind: 'text',
        content: 'Answer',
        citations: [{ sourceId: 'source-1', revisionId: 'revision-1' }],
        actions: [],
      },
    };
    expect(validResult(base, 'run-1', config)).toEqual({
      schemaVersion: 1,
      kind: 'text',
      id: 'run-1',
      content: 'Answer',
      citations: [{ sourceId: 'source-1', revisionId: 'revision-1' }],
      actions: [],
      status: 'completed',
    });
    const enriched = validResult(base, 'run-1', config, [
      {
        publicationId: 'publication-1',
        observedAt: '2026-01-01T00:00:00Z',
        verificationStatus: 'verified',
        qualityStatus: 'current',
        citation: {
          entityId: '018f27a2-91ec-7d25-a4f1-8f6c9c0a1bde',
          claimId: 'claim-1',
          sourceId: 'source-1',
          revisionId: 'revision-1',
          uri: 'knowledge://source-1',
          label: 'Canonical source',
        },
      },
    ]);
    expect(enriched?.citations[0]).toMatchObject({
      entityId: '018f27a2-91ec-7d25-a4f1-8f6c9c0a1bde',
      claimId: 'claim-1',
      publicationId: 'publication-1',
      observedAt: '2026-01-01T00:00:00Z',
      verificationStatus: 'verified',
      qualityStatus: 'current',
    });
    expect(
      validResult({ ...base, proposal: { ...base.proposal, actions: [{}] } }, 'run-1', config),
    ).toBeUndefined();
    const action = {
      capability: 'knowledge.contribution.prepare',
      version: '1',
      pendingApproval: true,
      metadata: { language: 'en', value: 'Verified contribution' },
    };
    expect(
      validResult(
        { ...base, proposal: { ...base.proposal, actions: [action] } },
        'run-1',
        config,
        [],
        { kind: 'password', scopes: ['knowledge:contribute'] },
      )?.actions,
    ).toEqual([action]);
    expect(validResult(base, 'run-2', config)).toBeUndefined();
  });

  it('advances through text deltas and exposes the completed proposal once', async () => {
    const completed = {
      schemaVersion: '1.0.0',
      runId: 'run-1',
      status: 'completed',
    };
    const frames = [
      {
        schemaVersion: '1.0.0',
        seq: 0,
        eventId: 'event-0',
        runId: 'run-1',
        kind: 'started',
        at: '2026-01-01T00:00:00Z',
        payload: {},
      },
      {
        schemaVersion: '1.0.0',
        seq: 1,
        eventId: 'event-1',
        runId: 'run-1',
        kind: 'text_delta',
        at: '2026-01-01T00:00:00.500Z',
        payload: { runId: 'run-1', delta: 'Answer' },
      },
      {
        schemaVersion: '1.0.0',
        seq: 2,
        eventId: 'event-2',
        runId: 'run-1',
        kind: 'completed',
        at: '2026-01-01T00:00:01Z',
        payload: completed,
      },
    ]
      .map((event) => `data: ${JSON.stringify(event)}\n\n`)
      .join('');
    const response = {
      body: new ReadableStream({
        start(controller) {
          controller.enqueue(new TextEncoder().encode(frames));
          controller.close();
        },
      }),
    };
    const result = await readEvents(response, 'run-1', { seq: -1 }, 1_000_000);
    expect(result.state).toEqual({ seq: 2, eventId: 'event-2' });
    expect(result.terminal.payload).toEqual(completed);
  });

  it.each(['failed', 'cancelled'])('preserves the %s terminal event', async (kind) => {
    const event = {
      schemaVersion: '1.0.0',
      seq: 0,
      eventId: `event-${kind}`,
      runId: 'run-1',
      kind,
      at: '2026-01-01T00:00:00Z',
      payload: kind === 'cancelled' ? { runId: 'run-1' } : { code: 'PROVIDER_UNAVAILABLE' },
    };
    const response = {
      body: new ReadableStream({
        start(controller) {
          controller.enqueue(new TextEncoder().encode(`data: ${JSON.stringify(event)}\n\n`));
          controller.close();
        },
      }),
    };

    await expect(readEvents(response, 'run-1')).resolves.toMatchObject({
      state: { seq: 0, eventId: `event-${kind}` },
      terminal: event,
    });
  });

  it('recovers a completed run by using its nested result payload', async () => {
    const result = {
      schemaVersion: '1.0.0',
      runId: 'run-1',
      status: 'completed',
      model: {
        manifestId: 'qwen3-4b-instruct-2507-q4km-b12977-v1',
        digest: 'sha256:a8875f43993f8afd91181c42e8a411e29f2828dd6a415e6d7e',
        version: 'test',
        kind: 'interim-open-weight',
        evaluationStatus: 'evaluated',
      },
      proposal: {
        kind: 'text',
        content: 'Hello',
        citations: [],
        actions: [],
      },
    };
    const fetcher = jest
      .fn()
      .mockResolvedValueOnce({
        ok: true,
        headers: { get: () => 'text/event-stream' },
        body: new ReadableStream({
          start(controller) {
            controller.close();
          },
        }),
      })
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          schemaVersion: '1.0.0',
          runId: 'run-1',
          status: 'completed',
          result,
        }),
      });
    const config = {
      gateway: {
        origin: 'https://intelligence.example',
        timeoutMs: 1000,
        maxStreamBytes: 1_000_000,
      },
    };

    await expect(
      recoverRun({ config, fetcher, runId: 'run-1', state: { seq: -1 } }),
    ).resolves.toEqual({
      runId: 'run-1',
      kind: 'completed',
      payload: result,
    });
  });

  it.each([
    ['unknown kind', { kind: 'tool_call' }],
    ['wrong run', { runId: 'run-2' }],
    ['non-monotonic sequence', { seq: 0 }],
    ['missing event ID', { eventId: undefined }],
    ['wrong schema', { schemaVersion: '2.0.0' }],
    ['invalid timestamp', { at: 'not-a-timestamp' }],
  ])('rejects an event with %s', async (_label, override) => {
    const event = {
      schemaVersion: '1.0.0',
      seq: 1,
      eventId: 'event-1',
      runId: 'run-1',
      kind: 'text_delta',
      at: '2026-01-01T00:00:00Z',
      payload: { runId: 'run-1', delta: 'Answer' },
      ...override,
    };
    const response = {
      body: new ReadableStream({
        start(controller) {
          controller.enqueue(new TextEncoder().encode(`data: ${JSON.stringify(event)}\n\n`));
          controller.close();
        },
      }),
    };

    await expect(readEvents(response, 'run-1', { seq: 0 })).rejects.toThrow('invalid event stream');
  });

  it('rejects malformed event data', async () => {
    const response = {
      body: new ReadableStream({
        start(controller) {
          controller.enqueue(new TextEncoder().encode('data: {"schemaVersion":\n\n'));
          controller.close();
        },
      }),
    };

    await expect(readEvents(response, 'run-1')).rejects.toThrow();
  });
});
