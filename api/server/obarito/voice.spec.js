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
      .send({
        conversationId: 'conversation-1',
        generationCreatedAt: 123,
        captureConsent: true,
        textFallbackConsent: false,
      });
    expect(response.status).toBe(200);
    expect(response.body).toEqual({
      url: 'wss://voice.obarito.test',
      token: 'short-lived-token',
    });
    expect(service.create).toHaveBeenCalledWith(
      expect.objectContaining({ actorId: 'guest-actor', tenantId: 'tenant-1' }),
      {
        conversationId: 'conversation-1',
        generationCreatedAt: 123,
        captureConsent: true,
        textFallbackConsent: false,
      },
    );
  });

  it('propagates a provider validation detail without reporting 503', async () => {
    const service = {
      create: jest.fn().mockResolvedValue({
        ok: false,
        error: {
          code: 'VOICE_PROVIDER_REJECTED',
          status: 422,
          detail: "request.continuation.actor contains unsupported field 'scopes'",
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

    const response = await request(app).post('/platform/voice/token').send({
      conversationId: 'conversation-1',
      generationCreatedAt: 123,
      captureConsent: true,
      textFallbackConsent: true,
    });

    expect(response.status).toBe(422);
    expect(response.body).toEqual({
      error: {
        code: 'VOICE_PROVIDER_REJECTED',
        type: 'about:blank',
        detail: "request.continuation.actor contains unsupported field 'scopes'",
      },
    });
  });

  it('exposes explicit dispatch, readiness, and fenced stop without secrets', async () => {
    const service = {
      dispatch: jest.fn().mockResolvedValue({
        ok: true,
        value: {
          schemaVersion: 1,
          sessionId: 'session-1',
          conversationId: 'conversation-1',
          generationCreatedAt: 123,
          status: 'created',
          revision: 0,
          createdAt: 100,
          updatedAt: 100,
          dispatchStatus: 'accepted',
          room: 'room-1',
          workerIdentity: 'worker-1',
          state: 'dispatching',
        },
      }),
      status: jest.fn().mockResolvedValue({
        ok: true,
        value: {
          readiness: {
            dispatchAccepted: true,
            roomJoined: true,
            sttReady: true,
            ttsReady: true,
            modelReady: true,
            heartbeatFresh: true,
            heartbeatAt: 101,
          },
        },
      }),
      stop: jest.fn().mockResolvedValue({
        ok: true,
        value: { status: 'stopped', generationStopped: true },
      }),
    };
    const app = express();
    app.use(express.json());
    app.use((req, _res, next) => {
      req.user = { id: 'user-1', tenantId: 'tenant-1' };
      req.obaritoActor = {
        identityId: 'actor-1',
        tenantId: 'tenant-1',
        scopes: ['inference:answer'],
      };
      next();
    });
    app.use(
      createVoiceRouter({
        config: { voice: { workerSecret: 'w'.repeat(32) } },
        service,
      }),
    );

    const dispatch = await request(app).post('/v1/voice/sessions/conversation-1/123/dispatch');
    const status = await request(app).get('/v1/voice/sessions/conversation-1/123');
    const stop = await request(app).post('/v1/voice/sessions/conversation-1/123/stop');

    expect(dispatch.status).toBe(200);
    expect(dispatch.body).toMatchObject({
      dispatchStatus: 'accepted',
      room: 'room-1',
      workerIdentity: 'worker-1',
    });
    expect(status.body.readiness).toMatchObject({
      dispatchAccepted: true,
      roomJoined: true,
      sttReady: true,
      ttsReady: true,
      modelReady: true,
      heartbeatFresh: true,
      heartbeatAt: 101,
    });
    expect(stop.body).toEqual({ status: 'stopped', generationStopped: true });
    expect(JSON.stringify({ ...dispatch.body, ...status.body, ...stop.body })).not.toMatch(
      /token|secret|ws:\/\/livekit/,
    );
  });
});
