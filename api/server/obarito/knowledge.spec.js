jest.mock('~/server/middleware', () => ({
  requireJwtAuth: (req, _res, next) => {
    const identityId = '019b2a3c-4d5e-7f60-8a1b-2c3d4e5f6a7b';
    const tenantId = '019b2a3c-4d5e-7f60-8a1b-000000000001';
    req.user = {
      id: 'user-1',
      openidId: req.get('x-test-conflict') ? `${identityId.slice(0, -1)}9` : identityId,
      tenantId,
    };
    req.authStrategy = 'platform';
    req.obaritoActor = req.get('x-test-missing')
      ? undefined
      : { kind: 'password', identityId, tenantId };
    next();
  },
}));
jest.mock('~/server/middleware/requireSameOrigin', () => (_req, _res, next) => next());

const express = require('express');
const request = require('supertest');
const { createKnowledgeRouter, id } = require('./knowledge');

const config = {
  knowledge: {
    origin: 'https://knowledge.obarito.test',
    timeoutMs: 1000,
    contributorToken: 'knowledge-service-token-0123456789',
  },
};

describe('OBARITO Knowledge adapter', () => {
  it('accepts bounded identifier strings only', () => {
    expect(id('entity-1')).toBe(true);
    expect(id('../secret')).toBe(false);
    expect(id('<script>')).toBe(false);
  });

  it('proxies public Knowledge search for guests without forwarding identity credentials', async () => {
    const fetcher = jest.fn().mockResolvedValue({
      ok: true,
      status: 200,
      headers: { get: () => null },
      json: async () => ({ items: [], total: 0 }),
    });
    const app = express();
    app.use('/api/obarito/knowledge', createKnowledgeRouter({ config, fetcher }));
    const response = await request(app)
      .get('/api/obarito/knowledge/v1/public/knowledge/search')
      .query({ q: 'cobalt', language: 'en', limit: '5', tag: ['one', 'two'] })
      .set('Cookie', 'analytics=ignored; obarito_session=guest-session-token')
      .set('Accept', 'application/json')
      .set('Content-Type', 'application/json')
      .set('Origin', 'http://experience:3080')
      .set('Authorization', 'Bearer forged')
      .set('x-obarito-tenant-id', 'forged-tenant')
      .set('x-obarito-subject-id', 'forged-subject');

    expect(response.status).toBe(200);
    expect(response.body).toEqual({ items: [], total: 0 });
    expect(fetcher).toHaveBeenCalledWith(
      'https://knowledge.obarito.test/v1/public/knowledge/search?q=cobalt&language=en&limit=5&tag=one&tag=two',
      expect.objectContaining({
        headers: {
          accept: 'application/json',
          cookie: 'obarito_session=guest-session-token',
        },
        redirect: 'error',
      }),
    );
  });

  it('allows public Knowledge search without a session cookie', async () => {
    const fetcher = jest.fn().mockResolvedValue({
      ok: true,
      status: 200,
      headers: { get: () => null },
      json: async () => ({ items: [] }),
    });
    const app = express();
    app.use('/api/obarito/knowledge', createKnowledgeRouter({ config, fetcher }));

    const response = await request(app).get(
      '/api/obarito/knowledge/v1/public/knowledge/search?q=cobalt',
    );

    expect(response.status).toBe(200);
    expect(fetcher.mock.calls[0][1].headers).toEqual({ accept: 'application/json' });
  });

  it('forwards an exact review with idempotency and version, then preserves ETag', async () => {
    const fetcher = jest.fn().mockResolvedValue({
      ok: true,
      status: 201,
      headers: { get: (name) => (name === 'etag' ? '"2"' : null) },
      json: async () => ({
        id: 'review-1',
        revisionId: 'revision-1',
        decision: 'approve',
      }),
    });
    const app = express();
    app.use(express.json());
    app.use('/api/obarito/knowledge', createKnowledgeRouter({ config, fetcher }));
    const response = await request(app)
      .post('/api/obarito/knowledge/revisions/revision-1/reviews')
      .set('Idempotency-Key', '12345678-1234-1234-1234-123456789012')
      .set('If-Match', '"1"')
      .send({ decision: 'approve', note: 'Verified', audience: 'private' });
    expect(response.status).toBe(201);
    expect(response.headers.etag).toBe('"2"');
    expect(fetcher).toHaveBeenCalledWith(
      'https://knowledge.obarito.test/v1/knowledge/revisions/revision-1/reviews',
      expect.objectContaining({
        method: 'POST',
        headers: expect.objectContaining({
          authorization: `Bearer ${config.knowledge.contributorToken}`,
          'idempotency-key': '12345678-1234-1234-1234-123456789012',
          'if-match': '"1"',
          'x-obarito-consumer-type': 'experience',
          'x-obarito-subject-id': '019b2a3c-4d5e-7f60-8a1b-2c3d4e5f6a7b',
          'x-obarito-tenant-id': '019b2a3c-4d5e-7f60-8a1b-000000000001',
        }),
      }),
    );
  });

  it('rejects missing or conflicting actor identity before Knowledge', async () => {
    const fetcher = jest.fn();
    const app = express();
    app.use(express.json());
    app.use('/api/obarito/knowledge', createKnowledgeRouter({ config, fetcher }));
    const missing = await request(app)
      .post('/api/obarito/knowledge/entities')
      .set('x-test-missing', 'true')
      .set('Idempotency-Key', '12345678-1234-1234-1234-123456789012')
      .send({ kind: 'service' });
    const conflict = await request(app)
      .post('/api/obarito/knowledge/entities')
      .set('x-test-conflict', 'true')
      .set('Idempotency-Key', '12345678-1234-1234-1234-123456789012')
      .send({ kind: 'service' });
    expect(missing.status).toBe(401);
    expect(conflict.status).toBe(401);
    expect(fetcher).not.toHaveBeenCalled();
  });

  it('never trusts incoming identity headers or returns service credentials', async () => {
    const fetcher = jest.fn().mockResolvedValue({
      ok: true,
      status: 201,
      headers: { get: () => null },
      json: async () => ({ id: 'entity-1' }),
    });
    const app = express();
    app.use(express.json());
    app.use('/api/obarito/knowledge', createKnowledgeRouter({ config, fetcher }));
    const response = await request(app)
      .post('/api/obarito/knowledge/entities')
      .set('Idempotency-Key', '12345678-1234-1234-1234-123456789012')
      .set('x-obarito-tenant-id', 'forged-tenant')
      .set('x-obarito-subject-id', 'forged-subject')
      .send({ kind: 'service' });
    expect(response.status).toBe(201);
    expect(response.text).not.toContain(config.knowledge.contributorToken);
    expect(fetcher.mock.calls[0][1].headers).toMatchObject({
      'x-obarito-tenant-id': '019b2a3c-4d5e-7f60-8a1b-000000000001',
      'x-obarito-subject-id': '019b2a3c-4d5e-7f60-8a1b-2c3d4e5f6a7b',
    });
  });

  it('does not invent a response when production Knowledge auth is unavailable', async () => {
    const fetcher = jest.fn().mockResolvedValue({
      ok: false,
      status: 503,
      headers: { get: () => null },
    });
    const app = express();
    app.use(express.json());
    app.use('/api/obarito/knowledge', createKnowledgeRouter({ config, fetcher }));
    const response = await request(app).get('/api/obarito/knowledge/entities/entity-1');
    expect(response.status).toBe(503);
    expect(response.body).toEqual({ code: 'KNOWLEDGE_UNAVAILABLE' });
  });
});
