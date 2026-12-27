jest.mock('~/server/middleware', () => ({
  requireJwtAuth: (req, _res, next) => {
    req.user = { id: 'user-1' };
    req.authStrategy = 'platform';
    req.obaritoActor = { kind: 'password' };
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
  },
};

describe('OBARITO Knowledge adapter', () => {
  it('accepts bounded identifier strings only', () => {
    expect(id('entity-1')).toBe(true);
    expect(id('../secret')).toBe(false);
    expect(id('<script>')).toBe(false);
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
          'idempotency-key': '12345678-1234-1234-1234-123456789012',
          'if-match': '"1"',
        }),
      }),
    );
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
