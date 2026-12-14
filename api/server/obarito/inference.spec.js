jest.mock('~/server/middleware', () => ({
  requireJwtAuth: (_req, _res, next) => next(),
}));

const { buildRun, readEvents, readRequest, validResult } = require('./inference');

const config = {
  gateway: {
    modelId: 'obarito-primary',
    modelDigest: `sha256:${'a'.repeat(64)}`,
    maxContextChars: 1000,
    maxOutputTokens: 4096,
    maxInputTokens: 16000,
    maxCostMinorUnits: 0,
    timeoutMs: 300000,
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

  it('maps exact citations and rejects actions or mismatched run identities', () => {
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
    expect(
      validResult({ ...base, proposal: { ...base.proposal, actions: [{}] } }, 'run-1', config),
    ).toBeUndefined();
    expect(validResult(base, 'run-2', config)).toBeUndefined();
  });

  it('accepts monotonic lifecycle events and exposes the completed proposal once', async () => {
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
    expect(result.state).toEqual({ seq: 1, eventId: 'event-1' });
    expect(result.terminal.payload).toEqual(completed);
  });
});
