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
      : {
          kind: req.get('x-test-guest') ? 'guest' : 'password',
          identityId,
          tenantId,
          scopes: req.get('x-test-reviewer') ? ['knowledge:review'] : ['knowledge:contribute'],
        };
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

  it('rejects malformed and oversized public discovery requests', async () => {
    const fetcher = jest.fn();
    const app = express();
    app.use(express.json());
    app.use('/api/obarito/knowledge', createKnowledgeRouter({ config, fetcher }));

    for (const response of [
      await request(app).get('/api/obarito/knowledge/v1/public/search?q='),
      await request(app).get('/api/obarito/knowledge/v1/public/search?q=x&limit=51'),
      await request(app).get(
        `/api/obarito/knowledge/v1/public/search?q=${'x'.repeat(501)}`,
      ),
      await request(app).get(
        '/api/obarito/knowledge/v1/public/search?q=cobalt&cursor=bad!cursor',
      ),
    ]) {
      expect(response.status).toBe(400);
      expect(response.body).toEqual({ code: 'INVALID_PUBLIC_SEARCH_REQUEST' });
    }
    expect(fetcher).not.toHaveBeenCalled();
  });

  it('returns a public timeout code and no fabricated result', async () => {
    const fetcher = jest.fn().mockRejectedValue(Object.assign(new Error('abort'), { name: 'AbortError' }));
    const app = express();
    app.use('/api/obarito/knowledge', createKnowledgeRouter({ config, fetcher }));
    const response = await request(app).get(
      '/api/obarito/knowledge/v1/public/search?q=cobalt&limit=5',
    );
    expect(response.status).toBe(504);
    expect(response.body).toEqual({ code: 'KNOWLEDGE_TIMEOUT' });
  });

  it('denies guest access to private contributor routes', async () => {
    const fetcher = jest.fn();
    const app = express();
    app.use('/api/obarito/knowledge', createKnowledgeRouter({ config, fetcher }));

    const response = await request(app)
      .get('/api/obarito/knowledge/contributors/me/contributions')
      .set('x-test-guest', 'true');

    expect(response.status).toBe(401);
    expect(fetcher).not.toHaveBeenCalled();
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
      .set('x-test-reviewer', 'true')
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
          'x-obarito-consumer-type': 'platform',
          'x-identity-id': '019b2a3c-4d5e-7f60-8a1b-2c3d4e5f6a7b',
          'x-tenant-id': '019b2a3c-4d5e-7f60-8a1b-000000000001',
        }),
      }),
    );
  });

  it('denies review and withdrawal without the explicit reviewer scope', async () => {
    const fetcher = jest.fn();
    const app = express();
    app.use(express.json());
    app.use('/api/obarito/knowledge', createKnowledgeRouter({ config, fetcher }));

    for (const path of [
      '/api/obarito/knowledge/revisions/revision-1/reviews',
      '/api/obarito/knowledge/publications/publication-1/withdraw',
    ]) {
      const response = await request(app)
        .post(path)
        .set('Idempotency-Key', '12345678-1234-1234-1234-123456789012')
        .set('If-Match', '"1"')
        .send({ decision: 'approve' });
      expect(response.status).toBe(403);
      expect(response.body).toEqual({ code: 'KNOWLEDGE_REVIEW_FORBIDDEN' });
    }
    expect(fetcher).not.toHaveBeenCalled();
  });

  it('uses the reviewer consumer only for review and withdrawal', async () => {
    const fetcher = jest.fn().mockResolvedValue({
      ok: true,
      status: 200,
      headers: { get: () => null },
      json: async () => ({}),
    });
    const app = express();
    app.use(express.json());
    app.use('/api/obarito/knowledge', createKnowledgeRouter({ config, fetcher }));

    for (const path of [
      '/api/obarito/knowledge/revisions/revision-1/reviews',
      '/api/obarito/knowledge/publications/publication-1/withdraw',
    ]) {
      await request(app)
        .post(path)
        .set('x-test-reviewer', 'true')
        .set('Idempotency-Key', '12345678-1234-1234-1234-123456789012')
        .set('If-Match', '"1"')
        .send({})
        .expect(200);
    }
    await request(app)
      .post('/api/obarito/knowledge/contributions/prepare')
      .set('x-test-reviewer', 'true')
      .set('Idempotency-Key', '12345678-1234-1234-1234-123456789012')
      .send({})
      .expect(200);

    expect(fetcher.mock.calls[0][1].headers['x-obarito-consumer-type']).toBe('platform');
    expect(fetcher.mock.calls[1][1].headers['x-obarito-consumer-type']).toBe('platform');
    expect(fetcher.mock.calls[2][1].headers['x-obarito-consumer-type']).toBe('experience');
  });

  it('requires If-Match for withdrawal and preserves reviewer ownership headers', async () => {
    const fetcher = jest.fn().mockResolvedValue({
      ok: true,
      status: 200,
      headers: { get: () => null },
      json: async () => ({ id: 'withdrawal-1', state: 'withdrawn' }),
    });
    const app = express();
    app.use(express.json());
    app.use('/api/obarito/knowledge', createKnowledgeRouter({ config, fetcher }));

    const missing = await request(app)
      .post('/api/obarito/knowledge/publications/publication-1/withdraw')
      .set('x-test-reviewer', 'true')
      .set('Idempotency-Key', '12345678-1234-1234-1234-123456789012')
      .send({ reason: 'Verified withdrawn' });
    expect(missing.status).toBe(412);
    expect(missing.body).toEqual({ code: 'KNOWLEDGE_VERSION_REQUIRED' });
    expect(fetcher).not.toHaveBeenCalled();

    const submitted = await request(app)
      .post('/api/obarito/knowledge/publications/publication-1/withdraw')
      .set('x-test-reviewer', 'true')
      .set('Idempotency-Key', '12345678-1234-1234-1234-123456789012')
      .set('If-Match', '"4"')
      .send({ reason: 'Verified withdrawn' });
    expect(submitted.status).toBe(200);
    expect(fetcher).toHaveBeenCalledWith(
      'https://knowledge.obarito.test/v1/knowledge/publications/publication-1/withdraw',
      expect.objectContaining({
        method: 'POST',
        headers: expect.objectContaining({
          'idempotency-key': '12345678-1234-1234-1234-123456789012',
          'if-match': '"4"',
          'x-identity-id': '019b2a3c-4d5e-7f60-8a1b-2c3d4e5f6a7b',
          'x-tenant-id': '019b2a3c-4d5e-7f60-8a1b-000000000001',
          'x-obarito-consumer-type': 'platform',
        }),
      }),
    );
  });

  it('requires If-Match for correction intake and supports replay-safe idempotency', async () => {
    const fetcher = jest.fn().mockResolvedValue({
      ok: true,
      status: 201,
      headers: { get: (name) => (name === 'etag' ? '"9"' : null) },
      json: async () => ({ id: 'correction-1', revisionId: 'revision-9', state: 'pending' }),
    });
    const app = express();
    app.use(express.json());
    app.use('/api/obarito/knowledge', createKnowledgeRouter({ config, fetcher }));

    const missing = await request(app)
      .post('/api/obarito/knowledge/intake/text')
      .set('Idempotency-Key', '12345678-1234-1234-1234-123456789012')
      .send({ entityId: 'entity-1', value: 'corrected' });
    expect(missing.status).toBe(412);
    expect(missing.body).toEqual({ code: 'KNOWLEDGE_VERSION_REQUIRED' });
    expect(fetcher).not.toHaveBeenCalled();

    const submitted = await request(app)
      .post('/api/obarito/knowledge/intake/text')
      .set('Idempotency-Key', '12345678-1234-1234-1234-123456789012')
      .set('If-Match', '"8"')
      .send({ entityId: 'entity-1', value: 'corrected' });
    expect(submitted.status).toBe(201);
    expect(submitted.headers.etag).toBe('"9"');
    expect(fetcher).toHaveBeenCalledWith(
      'https://knowledge.obarito.test/v1/knowledge/intake/text',
      expect.objectContaining({
        method: 'POST',
        headers: expect.objectContaining({
          'idempotency-key': '12345678-1234-1234-1234-123456789012',
          'if-match': '"8"',
          'x-identity-id': '019b2a3c-4d5e-7f60-8a1b-2c3d4e5f6a7b',
          'x-tenant-id': '019b2a3c-4d5e-7f60-8a1b-000000000001',
          'x-obarito-contributor-id': '019b2a3c-4d5e-7f60-8a1b-2c3d4e5f6a7b',
        }),
      }),
    );
  });

  it('forwards bounded private file intake without rewriting multipart bytes', async () => {
    const fetcher = jest.fn().mockResolvedValue({
      ok: true,
      status: 201,
      headers: { get: () => null },
      json: async () => ({ id: 'file-source-1', state: 'pending' }),
    });
    const app = express();
    app.use(express.json());
    app.use('/api/obarito/knowledge', createKnowledgeRouter({ config, fetcher }));
    const boundary = 'obarito-private-file';
    const payload = Buffer.from(
      `--${boundary}\r\n` +
        'Content-Disposition: form-data; name="metadata"\r\n\r\n' +
        '{"entityId":"entity-1"}\r\n' +
        `--${boundary}\r\n` +
        'Content-Disposition: form-data; name="file"; filename="evidence.txt"\r\n' +
        'Content-Type: text/plain\r\n\r\n' +
        'private evidence\r\n' +
        `--${boundary}--\r\n`,
    );

    const response = await request(app)
      .post('/api/obarito/knowledge/intake/files')
      .set('Content-Type', `multipart/form-data; boundary=${boundary}`)
      .set('Idempotency-Key', 'private-file-knowledge-0001')
      .set('If-Match', '"7"')
      .send(payload);

    expect(response.status).toBe(201);
    expect(fetcher).toHaveBeenCalledWith(
      'https://knowledge.obarito.test/v1/knowledge/intake/files',
      expect.objectContaining({
        method: 'POST',
        headers: expect.objectContaining({
          'content-type': `multipart/form-data; boundary=${boundary}`,
          'idempotency-key': 'private-file-knowledge-0001',
          'if-match': '"7"',
          'x-identity-id': '019b2a3c-4d5e-7f60-8a1b-2c3d4e5f6a7b',
          'x-tenant-id': '019b2a3c-4d5e-7f60-8a1b-000000000001',
        }),
        body: payload,
      }),
    );
  });

  it('rejects file intake before Knowledge unless multipart is explicit', async () => {
    const fetcher = jest.fn();
    const app = express();
    app.use(express.json());
    app.use('/api/obarito/knowledge', createKnowledgeRouter({ config, fetcher }));
    const response = await request(app)
      .post('/api/obarito/knowledge/intake/files')
      .set('Idempotency-Key', 'private-file-knowledge-0002')
      .set('If-Match', '"7"')
      .send({ entityId: 'entity-1' });

    expect(response.status).toBe(415);
    expect(response.body).toEqual({ code: 'KNOWLEDGE_FILE_MULTIPART_REQUIRED' });
    expect(fetcher).not.toHaveBeenCalled();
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
      'x-tenant-id': '019b2a3c-4d5e-7f60-8a1b-000000000001',
      'x-identity-id': '019b2a3c-4d5e-7f60-8a1b-2c3d4e5f6a7b',
    });
  });

  it('prepares, consents, and reads contributor lifecycle records with derived identity', async () => {
    const contributionId = '018f27a2-91ec-7d25-a4f1-8f6c9c0a1bde';
    const fetcher = jest.fn().mockResolvedValue({
      ok: true,
      status: 200,
      headers: { get: () => null },
      json: async () => ({ id: 'contribution-1', state: 'pending' }),
    });
    const app = express();
    app.use(express.json());
    app.use('/api/obarito/knowledge', createKnowledgeRouter({ config, fetcher }));

    for (const path of [
      '/api/obarito/knowledge/contributions/prepare',
      `/api/obarito/knowledge/contributions/${contributionId}/consent`,
    ]) {
      const response = await request(app)
        .post(path)
        .set('Idempotency-Key', '12345678-1234-1234-1234-123456789012')
        .send({ publicRetrieval: true });
      expect(response.status).toBe(200);
    }
    const list = await request(app).get('/api/obarito/knowledge/contributors/me/contributions');
    const detail = await request(app).get(`/api/obarito/knowledge/contributions/${contributionId}`);

    expect(list.status).toBe(200);
    expect(detail.status).toBe(200);
    expect(fetcher).toHaveBeenCalledTimes(4);
    for (const [, init] of fetcher.mock.calls) {
      expect(init.headers).toMatchObject({
        authorization: `Bearer ${config.knowledge.contributorToken}`,
        'x-identity-id': '019b2a3c-4d5e-7f60-8a1b-2c3d4e5f6a7b',
        'x-tenant-id': '019b2a3c-4d5e-7f60-8a1b-000000000001',
        'x-obarito-consumer-type': 'experience',
      });
    }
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
    expect(fetcher.mock.calls[0][1].headers).toMatchObject({
      authorization: `Bearer ${config.knowledge.contributorToken}`,
      'x-identity-id': '019b2a3c-4d5e-7f60-8a1b-2c3d4e5f6a7b',
    });
  });
});
