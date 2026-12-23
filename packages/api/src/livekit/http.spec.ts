import type { Request, Response } from 'express';
import type { createVoiceSessionService } from './service';
import type { VoiceSessionRecord } from './types';
import { createVoiceSessionHandlers, createVoiceSessionRequestFence } from './http';
import { generateVoiceCallbackToken } from '~/crypto/jwt';
import { WORKER_SECRET_HEADER } from './claim';

jest.mock('@librechat/data-schemas', () => ({ logger: { error: jest.fn() } }));

type Service = ReturnType<typeof createVoiceSessionService>;

function response() {
  const res = {
    status: jest.fn(),
    json: jest.fn(),
    set: jest.fn(),
    headersSent: false,
  };
  res.status.mockReturnValue(res);
  res.json.mockReturnValue(res);
  res.set.mockReturnValue(res);
  return res as unknown as Response & {
    status: jest.Mock;
    json: jest.Mock;
    set: jest.Mock;
  };
}

function service(): Service {
  return {
    create: jest.fn(),
    status: jest.fn(),
    stop: jest.fn(),
    claim: jest.fn(),
    bindGeneration: jest.fn(),
  } as unknown as Service;
}

describe('voice session handlers', () => {
  beforeAll(() => {
    process.env.JWT_SECRET = 'voice-http-test-secret';
    process.env.LIVEKIT_WORKER_SECRET = 'worker-secret';
  });

  it('rejects an unauthenticated create before calling the lifecycle', async () => {
    const lifecycle = service();
    const handlers = createVoiceSessionHandlers(lifecycle);
    const res = response();
    const req = {
      body: {},
      get: () => 'request-1',
      config: { speech: { livekit: { enabled: true } } },
    } as unknown as Request;

    await handlers.create(req, res);

    expect(res.status).toHaveBeenCalledWith(401);
    expect(lifecycle.create).not.toHaveBeenCalled();
  });

  it('rejects unknown create fields so secrets and citations cannot enter session state', async () => {
    const lifecycle = service();
    const handlers = createVoiceSessionHandlers(lifecycle);
    const res = response();
    const req = {
      user: { id: 'user-1', tenantId: 'tenant-1' },
      body: {
        conversationId: '11111111-1111-4111-8111-111111111111',
        citations: [{ source: 'private' }],
        apiSecret: 'not-allowed',
      },
      get: () => 'request-1',
      config: { speech: { livekit: { enabled: true } } },
    } as unknown as Request;

    await handlers.create(req, res);

    expect(res.status).toHaveBeenCalledWith(400);
    expect(res.json).toHaveBeenCalledWith({ code: 'VOICE_SESSION_INVALID_REQUEST' });
    expect(lifecycle.create).not.toHaveBeenCalled();
  });

  it('rejects worker claims without the exact server-side secret', async () => {
    const lifecycle = service();
    const handlers = createVoiceSessionHandlers(lifecycle);
    const res = response();
    const req = {
      headers: { [WORKER_SECRET_HEADER]: 'wrong-secret' },
      body: { sessionId: '22222222-2222-4222-8222-222222222222' },
    } as unknown as Request;

    await handlers.claim(req, res);

    expect(res.status).toHaveBeenCalledWith(401);
    expect(lifecycle.claim).not.toHaveBeenCalled();
  });

  it('rejects a late agent turn after the session revision was invalidated', async () => {
    const principal = {
      userId: 'user-1',
      tenantId: 'tenant-1',
      sessionId: '22222222-2222-4222-8222-222222222222',
      conversationId: '11111111-1111-4111-8111-111111111111',
      revision: 1,
    };
    const token = generateVoiceCallbackToken(principal);
    const record = {
      sessionId: principal.sessionId,
      userId: principal.userId,
      tenantId: principal.tenantId,
      conversationId: principal.conversationId,
      roomName: 'room-1',
      endpoint: 'agents',
      status: 'stopped',
      revision: 2,
      createdAt: 1,
      updatedAt: 2,
      expiresAt: 1000,
      maxSessionDuration: 60,
    } satisfies VoiceSessionRecord;
    const fence = createVoiceSessionRequestFence({
      get: async () => record,
      set: async () => undefined,
      getBinding: async () => null,
      setBinding: async () => undefined,
    });
    const req = {
      headers: { authorization: `Bearer ${token}` },
      body: { conversationId: principal.conversationId },
    } as unknown as Request;
    const res = response();
    const next = jest.fn();

    await fence(req, res, next);

    expect(res.status).toHaveBeenCalledWith(409);
    expect(res.json).toHaveBeenCalledWith({ code: 'VOICE_SESSION_STALE_CALLBACK' });
    expect(next).not.toHaveBeenCalled();
  });
});
