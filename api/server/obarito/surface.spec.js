const express = require('express');
const request = require('supertest');
const { Constants } = require('librechat-data-provider');
const { blocked, denyAlternateSurfaces, denyDirectOAuth } = require('./surface');

describe('OBARITO surface policy', () => {
  it.each([
    '/admin',
    '/models/catalog',
    '/endpoints/custom',
    '/agents/chat',
    '/mcp/servers',
    '/auth/login',
    '/auth/register',
    '/auth/passkey/register/options',
    '/auth/passkey/credential-1',
    '/user/delete',
    '/user/preferences',
    '/user/email/change',
    '/user/terms/accept',
  ])('hides alternate auth, model, admin, and tool paths: %s', (path) => {
    expect(blocked(path)).toBe(true);
  });

  it.each([
    '/config',
    '/convos',
    '/messages',
    '/files',
    '/ask',
    '/search',
    '/obarito/v1',
    '/auth/passkey/login/options',
    '/auth/passkey/login/verify',
    '/auth/logout',
    '/auth/refresh',
  ])('keeps the core chat path: %s', (path) => expect(blocked(path)).toBe(false));
  it('keeps the authenticated profile read but blocks account mutations', () => {
    expect(blocked('/user', 'GET')).toBe(false);
    expect(blocked('/user', 'PATCH')).toBe(true);
  });

  it('returns an explicit stable failure instead of a permissive fallback', () => {
    const response = { status: jest.fn().mockReturnThis(), json: jest.fn() };
    const next = jest.fn();
    denyAlternateSurfaces({ path: '/models' }, response, next);
    expect(response.status).toHaveBeenCalledWith(404);
    expect(response.json).toHaveBeenCalledWith({ code: 'EXPERIENCE_SURFACE_UNAVAILABLE' });
    expect(next).not.toHaveBeenCalled();
  });

  it('admits and normalizes the production BFF generation request', () => {
    const original = process.env.OBARITO_MODEL_ID;
    process.env.OBARITO_MODEL_ID = 'obarito-primary';
    const request = {
      method: 'POST',
      path: '/agents/chat/OBARITO',
      authStrategy: 'platform',
      obaritoActor: { kind: 'guest' },
      body: {
        endpoint: 'OBARITO',
        model: 'obarito-primary',
        conversationId: 'new',
        text: 'hello',
        messageId: 'user-1',
        overrideUserMessageId: 'user-1',
        overrideConvoId: 'conversation-1',
        responseMessageId: 'assistant-1',
        clientRequestId: 'request-1',
        parentMessageId: '00000000-0000-0000-0000-000000000000',
        generationProtocolVersion: 2,
      },
    };
    const response = { status: jest.fn().mockReturnThis(), json: jest.fn() };
    const next = jest.fn();

    denyAlternateSurfaces(request, response, next);

    expect(next).toHaveBeenCalledTimes(1);
    expect(request.body).toEqual(
      expect.objectContaining({
        endpointType: 'custom',
        spec: 'obarito',
        conversationId: 'new',
        overrideUserMessageId: `user-1${Constants.COMMON_DIVIDER}0`,
        overrideConvoId: `conversation-1${Constants.COMMON_DIVIDER}0`,
        generationProtocolVersion: 2,
      }),
    );
    expect(response.status).not.toHaveBeenCalled();
    if (original === undefined) delete process.env.OBARITO_MODEL_ID;
    else process.env.OBARITO_MODEL_ID = original;
  });

  it('preserves legacy and explicitly indexed OBARITO overrides', () => {
    const original = process.env.OBARITO_MODEL_ID;
    process.env.OBARITO_MODEL_ID = 'obarito-primary';
    const { COMMON_DIVIDER } = Constants;

    for (const body of [
      {
        generationProtocolVersion: 1,
        overrideUserMessageId: 'legacy-user',
        overrideConvoId: 'legacy-conversation',
      },
      {
        generationProtocolVersion: 2,
        overrideUserMessageId: `reused-user${COMMON_DIVIDER}1`,
        overrideConvoId: `reused-conversation${COMMON_DIVIDER}1`,
      },
    ]) {
      const req = {
        method: 'POST',
        path: '/agents/chat/OBARITO',
        authStrategy: 'platform',
        obaritoActor: { kind: 'guest' },
        body: {
          ...body,
          endpoint: 'OBARITO',
          model: 'obarito-primary',
        },
      };
      denyAlternateSurfaces(req, {}, jest.fn());
      expect(req.body).toEqual(expect.objectContaining(body));
    }

    if (original === undefined) delete process.env.OBARITO_MODEL_ID;
    else process.env.OBARITO_MODEL_ID = original;
  });

  it.each([
    ['GET', '/agents/chat/stream/019b2a3c-4d5e-7f60-8a1b-2c3d4e5f6a7b'],
    ['GET', '/agents/chat/status/019b2a3c-4d5e-7f60-8a1b-2c3d4e5f6a7b'],
    ['POST', '/agents/chat/abort'],
  ])('admits generation-v2 transport requests: %s %s', (method, path) => {
    const next = jest.fn();
    denyAlternateSurfaces(
      {
        method,
        path,
        authStrategy: 'platform',
        obaritoActor: { kind: 'guest' },
        body: {},
      },
      {},
      next,
    );
    expect(next).toHaveBeenCalledTimes(1);
  });

  it('exposes the production generation ACK-to-SSE network sequence', async () => {
    const original = process.env.OBARITO_MODEL_ID;
    process.env.OBARITO_MODEL_ID = 'obarito-primary';
    const app = express();
    app.use(express.json());
    app.use((req, _res, next) => {
      req.authStrategy = 'platform';
      req.obaritoActor = { kind: 'guest' };
      next();
    });
    app.use('/api', denyAlternateSurfaces);
    app.post('/api/agents/chat/OBARITO', (req, res) => {
      expect(req.body).toEqual(
        expect.objectContaining({
          endpointType: 'custom',
          spec: 'obarito',
          conversationId: 'new',
          generationProtocolVersion: 2,
        }),
      );
      res.set('X-LibreChat-Generation-Protocol', '2').json({
        status: 'started',
        streamId: '019b2a3c-4d5e-7f60-8a1b-2c3d4e5f6a7b',
        conversationId: '019b2a3c-4d5e-7f60-8a1b-2c3d4e5f6a7b',
        generationCreatedAt: 1000,
        responseMessageId: 'assistant-1',
        generationProtocolVersion: 2,
      });
    });
    app.get('/api/agents/chat/stream/:streamId', (req, res) => {
      expect(req.params.streamId).toBe('019b2a3c-4d5e-7f60-8a1b-2c3d4e5f6a7b');
      expect(req.query).toEqual({ generationCreatedAt: '1000', generationProtocolVersion: '2' });
      res
        .status(200)
        .type('text/event-stream')
        .send('data: {"final":true,"generationProtocolVersion":2}\n\n');
    });

    try {
      const ack = await request(app)
        .post('/api/agents/chat/OBARITO')
        .set('Cookie', 'obarito_session=guest-session')
        .set('X-LibreChat-Generation-Protocol', '2')
        .send({
          text: 'hello',
          sender: 'User',
          isCreatedByUser: true,
          endpoint: 'OBARITO',
          model: 'obarito-primary',
          conversationId: 'new',
          messageId: 'user-1',
          overrideUserMessageId: 'user-1',
          overrideConvoId: 'conversation-1',
          responseMessageId: 'assistant-1',
          clientRequestId: 'request-1',
          parentMessageId: '00000000-0000-0000-0000-000000000000',
          generationProtocolVersion: 2,
        });
      expect(ack.status).toBe(200);
      expect(ack.body).toEqual({
        status: 'started',
        streamId: expect.any(String),
        conversationId: expect.any(String),
        generationCreatedAt: 1000,
        responseMessageId: 'assistant-1',
        generationProtocolVersion: 2,
      });

      const stream = await request(app)
        .get(
          `/api/agents/chat/stream/${ack.body.streamId}?generationCreatedAt=${ack.body.generationCreatedAt}&generationProtocolVersion=2`,
        )
        .set('Cookie', 'obarito_session=guest-session')
        .set('X-LibreChat-Generation-Protocol', '2');
      expect(stream.status).toBe(200);
      expect(stream.headers['content-type']).toContain('text/event-stream');
      expect(stream.text).toContain('"final":true');
    } finally {
      if (original === undefined) delete process.env.OBARITO_MODEL_ID;
      else process.env.OBARITO_MODEL_ID = original;
    }
  });

  it('rejects direct OAuth navigation in canonical-gateway mode', () => {
    const response = { status: jest.fn().mockReturnThis(), json: jest.fn() };
    denyDirectOAuth({}, response);
    expect(response.status).toHaveBeenCalledWith(404);
    expect(response.json).toHaveBeenCalledWith({
      code: 'EXPERIENCE_CANONICAL_SIGN_IN_REQUIRED',
    });
  });
});
