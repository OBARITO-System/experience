jest.mock('~/server/middleware', () => ({
  requireJwtAuth: (_req, _res, next) => next(),
}));

const express = require('express');
const request = require('supertest');
const { createInferenceRouter } = require('./inference');

const PLATFORM = 'https://platform.obarito.test';
const KNOWLEDGE = 'https://knowledge.obarito.test';
const GATEWAY = 'https://intelligence.obarito.test';
const TOKEN = 'k'.repeat(40);
const PUBLICATION_ID = '019b2a3c-4d5e-7f60-8a1b-2c3d4e5f6b30';
const REVISION_ID = '019b2a3c-4d5e-7f60-8a1b-2c3d4e5f6b31';
const SOURCE_ID = '019b2a3c-4d5e-7f60-8a1b-2c3d4e5f6b32';

const config = {
  origin: 'https://experience.obarito.test',
  gateway: {
    origin: GATEWAY,
    runUrl: `${GATEWAY}/v1/inference/runs`,
    modelId: 'obarito-primary',
    modelDigest: `sha256:${'a'.repeat(64)}`,
    maxContextChars: 40000,
    maxOutputTokens: 512,
    maxInputTokens: 16000,
    maxCostMinorUnits: 0,
    maxStreamBytes: 2_000_000,
    timeoutMs: 30000,
  },
  platform: {
    origin: PLATFORM,
    grantsUrl: `${PLATFORM}/v1/inference/grants`,
    memoryUrl: `${PLATFORM}/v1/workspace/memory`,
    timeoutMs: 5000,
  },
  knowledge: {
    origin: KNOWLEDGE,
    timeoutMs: 5000,
    searchProjectionRetries: 0,
    searchProjectionDelayMs: 0,
    discoveryTimeoutMs: 2500,
    contributorToken: TOKEN,
  },
};

const actors = {
  amina: {
    identityId: '019b2a3c-4d5e-7f60-8a1b-2c3d4e5f6a7b',
    tenantId: '019b2a3c-4d5e-7f60-8a1b-000000000001',
    displayName: 'Amina',
    kind: 'password',
    scopes: ['inference:answer', 'knowledge:review'],
  },
  guest: {
    identityId: '019b2a3c-4d5e-7f60-8a1b-0000000000g1',
    tenantId: '019b2a3c-4d5e-7f60-8a1b-000000000002',
    displayName: 'Guest',
    kind: 'guest',
    scopes: ['inference:answer'],
  },
};

const json = (body, status = 200, headers = {}) => ({
  ok: status < 400,
  status,
  headers: { get: (name) => headers[name] ?? null },
  json: async () => body,
  text: async () => JSON.stringify(body),
});

/** In-memory Knowledge, Platform and Intelligence implementing the contracts the adapter uses. */
const network = () => {
  const state = { documents: [], utilization: [], knowledgeCalls: [], searches: [], runs: [] };
  const fetcher = jest.fn(async (url, init = {}) => {
    const { pathname } = new URL(url);
    const body = init.body ? JSON.parse(init.body) : undefined;
    const cookie = init.headers?.cookie;
    if (url.startsWith(KNOWLEDGE)) {
      state.knowledgeCalls.push({ pathname, headers: init.headers, body });
      if (pathname === '/v1/knowledge/contributions/prepare') {
        return json(
          {
            entity: { id: '019b2a3c-4d5e-7f60-8a1b-2c3d4e5f6b00' },
            source: { id: '019b2a3c-4d5e-7f60-8a1b-2c3d4e5f6b01' },
            contribution: {
              id: '019b2a3c-4d5e-7f60-8a1b-2c3d4e5f6b02',
              revisionId: '019b2a3c-4d5e-7f60-8a1b-2c3d4e5f6b03',
            },
            state: 'proposed',
            consent: { state: 'not_granted', requiredForPublic: true },
          },
          201,
        );
      }
      if (pathname === '/v1/knowledge/contributions/019b2a3c-4d5e-7f60-8a1b-2c3d4e5f6b02/consent') {
        return json(
          {
            id: '019b2a3c-4d5e-7f60-8a1b-2c3d4e5f6b04',
            contributionId: '019b2a3c-4d5e-7f60-8a1b-2c3d4e5f6b02',
            revisionId: '019b2a3c-4d5e-7f60-8a1b-2c3d4e5f6b03',
            publicRetrieval: true,
          },
          201,
        );
      }
      if (pathname === '/v1/knowledge/entities') {
        state.label = body.label;
        return json({ id: 'entity-1', label: body.label }, 201, { etag: '"1"' });
      }
      if (pathname === '/v1/knowledge/intake/text') {
        state.claim = body;
        return json({ id: 'contribution-1', revisionId: 'revision-1', state: 'submitted' }, 201);
      }
      if (pathname === '/v1/knowledge/revisions/revision-1/reviews') {
        state.documents.push({
          id: 'document-1',
          ownerId: init.headers['x-obarito-contributor-id'],
          audience: body.audience,
          title: state.label,
          snippet: `${state.claim.predicate}: ${state.claim.value}`,
        });
        return json({ id: 'review-1' }, 201, {
          location: '/v1/knowledge/publications/publication-1',
        });
      }
      if (pathname === '/v1/knowledge/projections/publication-1') {
        return json({
          publication: {
            id: 'publication-1',
            revisionId: 'revision-1',
            state: 'published',
            audience: 'public',
          },
          revision: { id: 'revision-1' },
          entity: { id: '018f27a2-91ec-7d25-a4f1-8f6c9c0a1bde', version: 9 },
          sources: [{ id: SOURCE_ID }],
          claim: { sourceIds: [SOURCE_ID] },
        });
      }
    }
    if (url === `${PLATFORM}/v1/search`) {
      state.searches.push({ body, cookie });
      const items = state.documents
        .filter((document) => document.audience === 'public')
        .map((document) => ({
          id: document.id,
          title: document.title,
          localized: { claimValue: document.snippet },
          score: 0.91,
          publicationId: PUBLICATION_ID,
          citation: {
            sourceId: SOURCE_ID,
            revisionId: REVISION_ID,
            sourceIds: [SOURCE_ID],
            label: document.title,
            attribution: 'Contributed by Amina',
          },
        }));
      return json({ items, nextCursor: null });
    }
    if (url === `${PLATFORM}/v1/contributor/knowledge-use`) {
      const document = state.documents.find((item) => item.audience === 'public');
      const reader = Object.values(actors).find(
        (actor) => cookie === `obarito_session=${actor.kind}`,
      );
      const key = init.headers['idempotency-key'];
      const duplicate = state.utilization.some((item) => item.idempotencyKey === key);
      state.utilization.push({
        ...body,
        idempotencyKey: key,
        origin: init.headers.origin,
        accept: init.headers.accept,
        contentType: init.headers['content-type'],
        cookie,
        eligible: document.ownerId !== reader.identityId,
        duplicate,
        ownerId: document.ownerId,
      });
      return json({ eligible: true, duplicate }, duplicate ? 200 : 201);
    }
    if (url === `${PLATFORM}/v1/workspace/memory`) return json({ items: [] });
    if (url === `${PLATFORM}/v1/personal/actions`) {
      if (body.operation === 'document.store') {
        const document = {
          id: '019b2a3c-4d5e-7f60-8a1b-2c3d4e5f6b20',
          version: 1,
          ...body.arguments,
        };
        state.documents.push(document);
        return json(
          {
            operationId: body.operationId,
            status: 'succeeded',
            revision: 1,
            citations: [],
            result: document,
          },
          201,
        );
      }
      if (body.operation === 'document.retrieve') {
        const document = state.documents.find((item) => item.id === body.arguments.documentId);
        return document
          ? json({
              operationId: body.operationId,
              status: 'succeeded',
              citations: [],
              result: document,
            })
          : json({ code: 'not_found' }, 404);
      }
    }
    if (url.startsWith(`${PLATFORM}/v1/inference/grants`)) {
      const actor = Object.values(actors).find((item) => cookie === `obarito_session=${item.kind}`);
      const grant = {
        id: 'grant-1',
        actorId: actor.identityId,
        tenantId: actor.tenantId,
        sessionId: 'session-1',
        audience: 'experience',
        scope: 'inference:answer',
      };
      if (init.method === 'DELETE') return json({}, 204);
      if (pathname.endsWith('/verify')) {
        return json({ permitted: true, grantId: grant.id, ...grant });
      }
      return json(grant, 201);
    }
    if (url === config.gateway.runUrl) {
      state.runs.push(body);
      return json({
        schemaVersion: '1.0.0',
        runId: body.runId,
        status: 'completed',
        model: {
          manifestId: config.gateway.modelId,
          digest: config.gateway.modelDigest,
          version: '1',
          kind: 'llm',
          evaluationStatus: 'evaluated',
        },
        proposal: {
          kind: 'text',
          content: body.input.evidence.length
            ? `According to OBARITO knowledge: ${body.input.evidence[0].text}`
            : 'I do not have published knowledge about that.',
          citations: [],
          actions: [],
        },
        usage: { inputTokens: 10, outputTokens: 10 },
      });
    }
    throw new Error(`Unexpected request ${init.method ?? 'GET'} ${url}`);
  });
  return { state, fetcher };
};

const app = (fetcher) => {
  const server = express();
  server.use(express.json());
  server.use((req, _res, next) => {
    req.obaritoActor = actors[req.get('x-test-actor')];
    next();
  });
  server.use('/', createInferenceRouter({ config, fetcher }));
  return server;
};

const ask = (server, actor, content, language = 'en-US') =>
  request(server)
    .post('/v1/chat/completions')
    .set('x-test-actor', actor)
    .set('cookie', `obarito_session=${actors[actor].kind}`)
    .set('accept-language', language)
    .send({ model: config.gateway.modelId, messages: [{ role: 'user', content }] });

const askMessages = (server, actor, messages) =>
  request(server)
    .post('/v1/chat/completions')
    .set('x-test-actor', actor)
    .set('cookie', `obarito_session=${actors[actor].kind}`)
    .set('accept-language', 'en-US')
    .send({ model: config.gateway.modelId, messages });

const resultOf = (response) => {
  const encoded = response.body.choices[0].message.content.match(
    /<!--OBARITO_RESULT:([A-Za-z0-9_-]+)-->/,
  )[1];
  return JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8'));
};

describe('OBARITO Living Knowledge Network journey', () => {
  it('keeps five ordered guest and authenticated turns across a reopened history', async () => {
    const { state, fetcher } = network();
    const conversations = { guest: [], amina: [] };
    const turn = async (actor, number) => {
      const text = `${actor} question ${number}`;
      const messages = [...conversations[actor], { role: 'user', content: text }];
      const response = await askMessages(app(fetcher), actor, messages);
      expect(response.status).toBe(200);
      const answer = resultOf(response);
      conversations[actor].push(
        { role: 'user', content: text },
        { role: 'assistant', content: response.body.choices[0].message.content },
      );
      return answer;
    };

    for (let index = 1; index <= 5; index += 1) {
      await turn('guest', index);
      await turn('amina', index);
    }

    const guestRuns = state.runs.filter((run) => run.actor.subjectId === actors.guest.identityId);
    const accountRuns = state.runs.filter((run) => run.actor.subjectId === actors.amina.identityId);
    expect(guestRuns).toHaveLength(5);
    expect(accountRuns).toHaveLength(5);
    expect(guestRuns[4].input.text).toContain('guest question 1');
    expect(guestRuns[4].input.text).toContain('guest question 5');
    expect(guestRuns[4].input.text).not.toContain('amina question');
    expect(accountRuns[4].input.text).not.toContain('guest question');

    const reopened = JSON.parse(JSON.stringify(conversations.guest));
    const response = await askMessages(app(fetcher), 'guest', [
      ...reopened,
      { role: 'user', content: 'guest reopened question' },
    ]);
    expect(response.status).toBe(200);
    expect(state.runs.at(-1).input.text).toContain('guest question 5');
    expect(resultOf(response).status).toBe('completed');
  });

  it('protects guest personal operations while retaining public discovery', async () => {
    const { state, fetcher } = network();
    const server = app(fetcher);
    const economy = await ask(server, 'guest', 'Show my Knowledge Economy');
    expect(economy.status).toBe(200);
    expect(resultOf(economy)).toMatchObject({
      kind: 'text',
      status: 'completed',
      actions: [],
    });
    expect(resultOf(economy).content).toContain('Sign in or create an account');
    expect(state.runs).toHaveLength(0);
    const publicAnswer = await ask(server, 'guest', 'Where can I test my well water?');
    expect(publicAnswer.status).toBe(200);
    expect(state.runs.at(-1).actor.subjectId).toBe(actors.guest.identityId);
  });

  it('creates approval-gated personal proposals without invoking model inference', async () => {
    const { state, fetcher } = network();
    const server = app(fetcher);
    const cases = [
      [
        'Create a task titled Call the clinic with note Ask for Saturday hours',
        'task.create',
        { title: 'Call the clinic', note: 'Ask for Saturday hours' },
      ],
      [
        'Update the task Call the clinic with note Ask for Sunday hours',
        'task.update',
        { target: 'Call the clinic', note: 'Ask for Sunday hours' },
      ],
      [
        'Complete the task titled "Call the clinic".',
        'task.update',
        { target: 'Call the clinic', state: 'completed' },
      ],
      [
        'Store a document named Clinic notes with content Saturday at 10',
        'document.store',
        { name: 'Clinic notes', content: 'Saturday at 10' },
      ],
      [
        'Correct the memory I prefer mornings to I prefer afternoons because My schedule changed',
        'memory.correct',
        {
          target: 'I prefer mornings',
          content: 'I prefer afternoons',
          reason: 'My schedule changed',
        },
      ],
    ];

    for (const [prompt, capability, metadata] of cases) {
      const response = await ask(server, 'amina', prompt);
      expect(response.status).toBe(200);
      expect(resultOf(response)).toMatchObject({
        status: 'pending',
        actions: [
          {
            capability,
            pendingApproval: true,
            metadata,
          },
        ],
      });
    }
    expect(state.runs).toEqual([]);
  });

  it('stores a document after confirmation and retrieves it immediately', async () => {
    const { state, fetcher } = network();
    const server = app(fetcher);
    const proposal = await ask(
      server,
      'amina',
      'Store a document named "checkup.md" containing "Bring previous reports"',
    );
    expect(resultOf(proposal)).toMatchObject({
      status: 'pending',
      actions: [{ capability: 'document.store', pendingApproval: true }],
    });
    const stored = await askMessages(server, 'amina', [
      { role: 'user', content: 'Store a document' },
      { role: 'assistant', content: proposal.body.choices[0].message.content },
      { role: 'user', content: 'Yes, do it' },
    ]);
    expect(resultOf(stored)).toMatchObject({
      status: 'completed',
      content: {
        capability: 'document.store',
        result: { name: 'checkup.md', content: 'Bring previous reports' },
      },
    });
    const opened = await askMessages(server, 'amina', [
      { role: 'user', content: 'Store a document' },
      { role: 'assistant', content: proposal.body.choices[0].message.content },
      { role: 'user', content: 'Yes, do it' },
      { role: 'assistant', content: stored.body.choices[0].message.content },
      { role: 'user', content: 'Open the document named "checkup.md"' },
    ]);
    expect(resultOf(opened)).toMatchObject({
      status: 'completed',
      actions: [],
      content: {
        capability: 'document.retrieve',
        result: { name: 'checkup.md', content: 'Bring previous reports' },
      },
    });
    expect(state.runs).toEqual([]);

    const guest = await ask(app(fetcher), 'guest', 'Open the document named "checkup.md"');
    expect(resultOf(guest)).toMatchObject({ status: 'completed', actions: [] });
    expect(resultOf(guest).content).toContain('Sign in or create an account');
    expect(state.runs).toEqual([]);
  });

  it('returns a reviewable proposal before guest-grounded publication use', async () => {
    const { state, fetcher } = network();
    const server = app(fetcher);

    const published = await ask(
      server,
      'amina',
      'Publish: The Mirpur community clinic tests well water for arsenic free of charge on Saturdays.',
    );
    expect(published.status).toBe(200);
    expect(resultOf(published)).toMatchObject({
      status: 'pending',
      actions: [
        {
          capability: 'knowledge.contribution.prepare',
          version: '1',
          pendingApproval: true,
          metadata: {
            label: 'The Mirpur community clinic',
            language: 'en',
            attribution: 'Contributed to OBARITO by Amina',
            rights: {
              retrieve: true,
              redistribute: true,
              commercialize: false,
              train: false,
              publicAuthorized: true,
            },
          },
        },
      ],
    });
    expect(state.knowledgeCalls).toEqual([]);
    const prepared = await askMessages(server, 'amina', [
      { role: 'user', content: 'Publish: The Mirpur community clinic tests well water.' },
      { role: 'assistant', content: published.body.choices[0].message.content },
      { role: 'user', content: 'Yes, do it' },
    ]);
    expect(prepared.status).toBe(200);
    const preparation = resultOf(prepared);
    expect(preparation).toMatchObject({
      status: 'pending',
      actions: [
        {
          capability: 'knowledge.contribution.consent',
          pendingApproval: true,
          metadata: {
            contributionId: '019b2a3c-4d5e-7f60-8a1b-2c3d4e5f6b02',
            publicRetrieval: true,
          },
        },
      ],
    });
    const consented = await askMessages(server, 'amina', [
      { role: 'user', content: 'Yes, do it' },
      { role: 'assistant', content: prepared.body.choices[0].message.content },
      { role: 'user', content: 'Yes, publish this' },
    ]);
    expect(consented.status).toBe(200);
    expect(resultOf(consented)).toMatchObject({
      status: 'completed',
      actions: [],
      content: {
        capability: 'knowledge.contribution.consent',
        result: { publicRetrieval: true },
      },
    });
    expect(state.knowledgeCalls.map(({ pathname }) => pathname)).toEqual([
      '/v1/knowledge/contributions/prepare',
      '/v1/knowledge/contributions/019b2a3c-4d5e-7f60-8a1b-2c3d4e5f6b02/consent',
    ]);
    expect(state.knowledgeCalls[0].body).toEqual(
      expect.objectContaining({
        language: 'en',
        attribution: 'Contributed to OBARITO by Amina',
        rights: {
          retrieve: true,
          redistribute: true,
          commercialize: false,
          train: false,
          publicAuthorized: true,
        },
      }),
    );
    state.documents.push({
      id: 'document-1',
      ownerId: actors.amina.identityId,
      audience: 'public',
      title: 'The Mirpur community clinic',
      snippet: 'মিরপুর কমিউনিটি ক্লিনিক প্রতি শনিবার বিনামূল্যে কূপের পানিতে আর্সেনিক পরীক্ষা করে।',
    });

    const answered = await ask(server, 'guest', 'Where can I test my well water for arsenic?');
    expect(answered.status).toBe(200);
    expect(state.searches.at(-1).body).toMatchObject({ scope: 'public', languages: [] });
    expect(state.runs.at(-1).input.evidence).toEqual([
      expect.objectContaining({
        sourceId: SOURCE_ID,
        revisionId: REVISION_ID,
        text: expect.stringContaining('মিরপুর কমিউনিটি ক্লিনিক'),
      }),
    ]);
    expect(state.runs.at(-1).requiresEvidence).toBe(true);
    const result = resultOf(answered);
    expect(result.content).toContain('মিরপুর কমিউনিটি ক্লিনিক');
    expect(result.citations).toEqual([
      expect.objectContaining({
        sourceId: SOURCE_ID,
        revisionId: REVISION_ID,
        label: 'The Mirpur community clinic',
        publicationId: PUBLICATION_ID,
        attribution: 'Contributed by Amina',
      }),
    ]);

    await new Promise((resolve) => setImmediate(resolve));
    expect(state.utilization).toEqual([
      expect.objectContaining({
        publicationId: PUBLICATION_ID,
        revisionId: REVISION_ID,
        sourceIds: [SOURCE_ID],
        evidenceId: expect.stringMatching(/^evidence-[a-f0-9]{64}$/),
        effectKey: expect.stringMatching(/^answer-[a-f0-9]{64}$/),
        operation: 'answer',
        queryId: expect.stringMatching(
          /^[0-9a-f]{8}-[0-9a-f]{4}-[1-7][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i,
        ),
        occurredAt: expect.stringMatching(/^\d{4}-\d{2}-\d{2}T00:00:00\.000Z$/),
        idempotencyKey: expect.stringMatching(/^knowledge-use-[a-f0-9]{64}$/),
        origin: config.origin,
        accept: 'application/json',
        contentType: 'application/json',
        cookie: 'obarito_session=guest',
        ownerId: actors.amina.identityId,
        eligible: true,
        duplicate: false,
      }),
    ]);
  });

  it('matches review rediscovery scope to the approved audience', async () => {
    const { state, fetcher } = network();
    const server = app(fetcher);
    const revisionId = '019b2a3c-4d5e-7f60-8a1b-2c3d4e5f6b31';
    const publicReview = `/obarito service review ${JSON.stringify({
      revisionId,
      ifMatch: '"1"',
      decision: 'approve',
      note: 'Verified',
      audience: 'public',
      query: 'where can I test my well water',
    })}`;
    await ask(server, 'amina', publicReview);
    expect(state.searches.at(-1).body).toMatchObject({
      query: 'where can I test my well water',
      scope: 'public',
    });

    const privateReview = `/obarito service review ${JSON.stringify({
      revisionId,
      ifMatch: '"1"',
      decision: 'approve',
      note: 'Verified',
      audience: 'private',
      query: 'where can I test my private report',
    })}`;
    await ask(server, 'amina', privateReview);
    expect(state.searches.at(-1).body).toMatchObject({
      query: 'where can I test my private report',
      scope: 'tenant',
    });
  });

  it('uses dominant Bengali content when the browser transport defaults to English', async () => {
    const { state, fetcher } = network();
    const server = app(fetcher);
    const content =
      'মিরপুর কমিউনিটি ক্লিনিক প্রতি শনিবার বিনামূল্যে কূপের পানিতে আর্সেনিক পরীক্ষা করে।';
    const published = await ask(server, 'amina', `Publish: ${content}`, 'en-US');

    expect(resultOf(published)).toMatchObject({
      status: 'pending',
      actions: [
        {
          capability: 'knowledge.contribution.prepare',
          metadata: { language: 'bn', value: content },
        },
      ],
    });

    const prepared = await askMessages(server, 'amina', [
      { role: 'user', content: `Publish: ${content}` },
      { role: 'assistant', content: published.body.choices[0].message.content },
      { role: 'user', content: 'Yes, do it' },
    ]);
    expect(prepared.status).toBe(200);
    expect(state.knowledgeCalls[0].body).toEqual(
      expect.objectContaining({ language: 'bn', value: content }),
    );
  });

  it('asks guests to sign in before publishing and never reaches Knowledge', async () => {
    const { state, fetcher } = network();
    const response = await ask(app(fetcher), 'guest', 'Publish: my private notes about something');
    expect(response.status).toBe(200);
    expect(resultOf(response).content).toContain('sign in or create an account');
    expect(state.knowledgeCalls).toEqual([]);
  });

  it('answers without knowledge when discovery is slow or unavailable', async () => {
    const { state, fetcher } = network();
    const failing = jest.fn((url, init) =>
      url === `${PLATFORM}/v1/search`
        ? Promise.reject(Object.assign(new Error('timeout'), { name: 'TimeoutError' }))
        : fetcher(url, init),
    );
    const response = await ask(app(failing), 'guest', 'How do I renew a passport?');
    expect(response.status).toBe(200);
    expect(state.runs.at(-1).input.evidence).toEqual([]);
    expect(state.runs.at(-1).requiresEvidence).toBe(false);
  });
});
