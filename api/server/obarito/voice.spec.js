jest.mock('~/server/middleware', () => ({
  requireJwtAuth: (req, res, next) =>
    req.user ? next() : res.status(401).json({ code: 'PLATFORM_SESSION_REQUIRED' }),
}));
jest.mock('@librechat/api', () => ({
  GenerationJobManager: {},
  createVoiceService: jest.fn(),
  createVoiceContinuation: jest.fn(),
  mintVoiceToken: jest.fn(),
}));
jest.mock('~/models', () => ({}));
jest.mock('~/server/middleware/requireSameOrigin', () => (_req, _res, next) => next());

const express = require('express');
const request = require('supertest');
const { createVoiceRouter, createVoiceTokenRouter } = require('./voice');

describe('OBARITO voice routes', () => {
  it('denies unauthenticated lifecycle create', async () => {
    const service = { create: jest.fn() };
    const app = express();
    app.use(express.json());
    app.use(
      createVoiceRouter({
        config: {
          voice: {
            workerSecret: 'w'.repeat(32),
          },
        },
        service,
      }),
    );

    const response = await request(app).post('/v1/voice/sessions').send({
      conversationId: 'conversation-1',
      generationCreatedAt: 1,
    });

    expect(response.status).toBe(401);
    expect(response.body).toEqual({ code: 'PLATFORM_SESSION_REQUIRED' });
    expect(service.create).not.toHaveBeenCalled();
  });

  it('returns only the public voice token fields for the compatibility route', async () => {
    const service = {
      create: jest.fn().mockResolvedValue({
        ok: true,
        value: {
          url: 'wss://voice.obarito.test',
          token: 'short-lived-token',
          sessionId: 'must-not-leak',
          roomName: 'must-not-leak',
        },
      }),
    };
    const app = express();
    app.use(express.json());
    app.use((req, _res, next) => {
      req.user = { id: 'guest-user', tenantId: 'tenant-1' };
      req.obaritoActor = {
        identityId: 'guest-actor',
        tenantId: 'tenant-1',
        kind: 'guest',
        scopes: ['inference:answer'],
      };
      next();
    });
    app.use(
      createVoiceTokenRouter({
        config: { voice: { workerSecret: 'w'.repeat(32) } },
        service,
      }),
    );
    const response = await request(app)
      .post('/platform/voice/token')
      .set('Cookie', 'obarito_session=guest-session-token')
      .send({ conversationId: 'conversation-1', generationCreatedAt: 123 });
    expect(response.status).toBe(200);
    expect(response.body).toEqual({
      url: 'wss://voice.obarito.test',
      token: 'short-lived-token',
    });
    expect(service.create).toHaveBeenCalledWith(
      expect.objectContaining({ actorId: 'guest-actor', tenantId: 'tenant-1' }),
      { conversationId: 'conversation-1', generationCreatedAt: 123 },
    );
  });
});
