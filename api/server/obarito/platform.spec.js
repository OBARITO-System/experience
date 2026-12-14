jest.mock('~/server/middleware/requireSameOrigin', () => (_req, _res, next) => next());
jest.mock('~/server/middleware', () => ({
  requireJwtAuth: (req, _res, next) => {
    req.obaritoActor = { tenantId: 'tenant-1', identityId: 'identity-1' };
    req.user = {
      id: 'user-1',
      name: 'Person',
      username: 'person',
      provider: 'platform',
      role: 'USER',
      federatedTokens: { access_token: 'must-not-leak' },
    };
    next();
  },
}));

const express = require('express');
const request = require('supertest');
const { createPlatformRouter } = require('./platform');

const config = {
  platform: {
    origin: 'https://platform.obarito.test',
    timeoutMs: 1000,
    passkeyOptionsUrl: 'https://platform.obarito.test/v1/auth/passkeys/authenticate/options',
    passkeyVerifyUrl: 'https://platform.obarito.test/v1/auth/passkeys/authenticate/verify',
    sessionsUrl: 'https://platform.obarito.test/v1/sessions',
  },
};

const createApp = (fetcher) => {
  const app = express();
  app.use(express.json());
  app.use('/api', createPlatformRouter({ config, fetcher }));
  return app;
};

describe('OBARITO Platform adapter', () => {
  it('maps the implemented passkey options contract to LibreChat', async () => {
    const fetcher = jest.fn().mockResolvedValue({
      ok: true,
      status: 200,
      headers: { getSetCookie: () => [] },
      json: async () => ({ challengeId: 'challenge-1', options: { challenge: 'encoded' } }),
    });
    const response = await request(createApp(fetcher))
      .post('/api/auth/passkeys/login/options')
      .send({});
    expect(response.status).toBe(200);
    expect(response.body).toEqual({
      options: { challenge: 'encoded' },
      sessionId: 'challenge-1',
    });
  });

  it('projects verification and the Platform cookie without exposing its session in JSON', async () => {
    const fetcher = jest.fn().mockResolvedValue({
      ok: true,
      status: 201,
      headers: {
        getSetCookie: () => [
          'obarito_session=opaque; Path=/; HttpOnly; SameSite=Strict; Domain=platform.test',
        ],
      },
    });
    const response = await request(createApp(fetcher))
      .post('/api/auth/passkeys/login/verify')
      .send({ sessionId: 'challenge-1', credential: { id: 'credential-1' } });
    expect(response.status).toBe(200);
    expect(response.body).toEqual({});
    expect(response.headers['set-cookie'][0]).toContain('obarito_session=opaque');
    expect(response.headers['set-cookie'][0]).not.toContain('Domain=');
    expect(fetcher).toHaveBeenCalledWith(
      config.platform.passkeyVerifyUrl,
      expect.objectContaining({
        body: JSON.stringify({
          challengeId: 'challenge-1',
          response: { id: 'credential-1' },
          device: { name: 'OBARITO Web', platform: 'web' },
        }),
      }),
    );
  });

  it('proxies logout through the canonical session and clears the Experience cookie', async () => {
    const fetcher = jest.fn().mockResolvedValue({ ok: true, status: 204 });
    const response = await request(createApp(fetcher))
      .post('/api/auth/logout')
      .set('Cookie', 'obarito_session=opaque');
    expect(response.status).toBe(204);
    expect(fetcher).toHaveBeenCalledWith(
      config.platform.sessionsUrl,
      expect.objectContaining({
        method: 'DELETE',
        headers: expect.objectContaining({ cookie: 'obarito_session=opaque' }),
      }),
    );
    expect(response.headers['set-cookie'][0]).toContain('obarito_session=');
  });

  it('returns a non-credential marker and safe user projection for cookie refresh', async () => {
    const fetcher = jest.fn();
    const response = await request(createApp(fetcher)).post('/api/auth/refresh');
    expect(response.status).toBe(200);
    expect(response.body.token).toBe('platform-session');
    expect(response.body.user.email).toBe('');
    expect(response.body.user).not.toHaveProperty('federatedTokens');
  });

  it('forwards implemented workspace routes with session, ETag and idempotency only', async () => {
    const fetcher = jest.fn().mockResolvedValue({
      ok: true,
      status: 201,
      json: async () => ({ id: 'output-1' }),
    });
    const response = await request(createApp(fetcher))
      .post('/api/platform/workspace/outputs')
      .set('Cookie', 'obarito_session=opaque')
      .set('Idempotency-Key', 'idem-1')
      .set('If-Match', '7')
      .send({ name: 'answer.md' });
    expect(response.status).toBe(201);
    const options = fetcher.mock.calls[0][1];
    expect(options.headers).toEqual({
      accept: 'application/json',
      cookie: 'obarito_session=opaque',
      'content-type': 'application/json',
      'idempotency-key': 'idem-1',
      'if-match': '7',
    });
    expect(options.headers).not.toHaveProperty('x-tenant-id');
  });

  it('forwards the exact tenant Search request without identity headers', async () => {
    const fetcher = jest.fn().mockResolvedValue({
      ok: true,
      status: 200,
      headers: { get: () => null },
      json: async () => ({ items: [], nextCursor: null }),
    });
    const body = {
      query: 'OBARITO',
      scope: 'tenant',
      languages: ['en'],
      limit: 10,
      cursor: null,
      filters: {},
    };
    await request(createApp(fetcher))
      .post('/api/platform/search')
      .set('Cookie', 'obarito_session=opaque')
      .send(body);
    expect(fetcher).toHaveBeenCalledWith(
      'https://platform.obarito.test/v1/search',
      expect.objectContaining({ body: JSON.stringify(body) }),
    );
  });
});
