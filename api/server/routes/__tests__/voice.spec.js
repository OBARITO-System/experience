const express = require('express');
const request = require('supertest');

const mockCreate = jest.fn((_req, res) => res.status(201).json({ status: 'starting' }));
const mockStatus = jest.fn((_req, res) => res.status(200).json({ status: 'active' }));
const mockStop = jest.fn((_req, res) => res.status(200).json({ status: 'stopped' }));
const mockClaim = jest.fn((_req, res) => res.status(200).json({ callbackToken: 'opaque' }));
const mockBind = jest.fn((_req, res) => res.status(200).json({ status: 'active' }));

jest.mock('@librechat/api', () => ({
  GenerationJobManager: {},
  createDistributedLock: jest.fn(() => ({})),
  createVoiceSessionStore: jest.fn(() => ({})),
  createVoiceSessionService: jest.fn(() => ({})),
  createVoiceSessionHandlers: jest.fn(() => ({
    create: mockCreate,
    status: mockStatus,
    stop: mockStop,
    claim: mockClaim,
    bindGeneration: mockBind,
  })),
  ioredisClient: undefined,
  stopGeneration: jest.fn(),
}));

jest.mock('~/models', () => ({
  getConvoOwnership: jest.fn(),
}));

jest.mock('~/server/services/Agents/stop', () => ({}));

jest.mock('~/server/middleware', () => ({
  configMiddleware: (req, _res, next) => {
    req.config = { speech: { livekit: { enabled: true } } };
    next();
  },
  checkBan: (_req, _res, next) => next(),
  uaParser: (_req, _res, next) => next(),
  requireJwtAuth: (req, res, next) => {
    const user = req.get('x-test-user');
    if (!user) return res.status(401).json({ code: 'UNAUTHORIZED' });
    req.user = { id: user, tenantId: req.get('x-test-tenant') || undefined };
    next();
  },
}));

const router = require('../voice');

describe('voice session routes', () => {
  const app = express();
  app.use(express.json());
  app.use('/api/voice', router);

  beforeEach(() => {
    jest.clearAllMocks();
  });

  it.each([
    ['post', '/api/voice/sessions'],
    ['get', '/api/voice/sessions/session-1'],
    ['post', '/api/voice/sessions/session-1/stop'],
    ['post', '/api/voice/sessions/session-1/cancel'],
    ['post', '/api/voice/sessions/session-1/generation'],
  ])('requires authentication for %s %s', async (method, path) => {
    const response = await request(app)[method](path).send({});
    expect(response.status).toBe(401);
  });

  it('keeps the worker claim outside JWT authentication', async () => {
    await request(app)
      .post('/api/voice/sessions/claim')
      .send({ sessionId: 'session-1' })
      .expect(200);
    expect(mockClaim).toHaveBeenCalledTimes(1);
  });

  it.each([['/api/voice/sessions/session-1/stop'], ['/api/voice/sessions/session-1/cancel']])(
    'routes authenticated cancellation through the same stop handler for %s',
    async (path) => {
      await request(app)
        .post(path)
        .set('x-test-user', 'user-1')
        .set('x-test-tenant', 'tenant-1')
        .send({})
        .expect(200);
      expect(mockStop).toHaveBeenCalledTimes(1);
    },
  );
});
