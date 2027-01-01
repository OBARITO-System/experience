jest.mock('~/server/middleware/requireSameOrigin', () => (_req, _res, next) => next());
jest.mock('~/server/middleware', () => ({
  requireJwtAuth: (req, _res, next) => {
    req.obaritoActor = {
      tenantId: 'tenant-1',
      identityId: 'identity-1',
      kind: req.get('x-test-kind') ?? 'password',
    };
    req.authStrategy = 'platform';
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
  origin: 'https://experience.obarito.test',
  platform: {
    origin: 'https://platform.obarito.test',
    timeoutMs: 1000,
    passkeyOptionsUrl: 'https://platform.obarito.test/v1/auth/passkeys/authenticate/options',
    passkeyVerifyUrl: 'https://platform.obarito.test/v1/auth/passkeys/authenticate/verify',
    sessionsUrl: 'https://platform.obarito.test/v1/sessions',
    meUrl: 'https://platform.obarito.test/v1/me',
    guestUrl: 'https://platform.obarito.test/v1/auth/guest',
    passwordLoginUrl: 'https://platform.obarito.test/v1/auth/password/login',
    passwordRegisterUrl: 'https://platform.obarito.test/v1/auth/password/register',
  },
};

const createApp = (fetcher, before) => {
  const app = express();
  app.use(express.json());
  if (before) app.use(before);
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
      .post('/api/auth/passkey/login/options')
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
      .post('/api/auth/passkey/login/verify')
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
    const response = await request(
      createApp(fetcher, (req, _res, next) => {
        req.authStrategy = 'platform';
        req.obaritoActor = { kind: 'password' };
        req.user = { id: 'user-1', name: 'Person', federatedTokens: { access_token: 'x' } };
        next();
      }),
    ).post('/api/auth/refresh');
    expect(response.body.user.obaritoKind).toBe('password');
    expect(response.status).toBe(200);
    expect(response.body.token).toBe('platform-session');
    expect(response.body.user.email).toBe('');
    expect(response.body.user).not.toHaveProperty('federatedTokens');
  });

  it('starts a guest session when refresh has no Platform session', async () => {
    const fetcher = jest.fn().mockResolvedValueOnce({
      ok: true,
      status: 201,
      headers: { getSetCookie: () => ['obarito_session=guest-token-0123456789; Path=/; HttpOnly'] },
    });
    fetcher.mockResolvedValueOnce({ ok: false, status: 503 });
    const response = await request(createApp(fetcher)).post('/api/auth/refresh');
    expect(fetcher.mock.calls[0][0]).toBe(config.platform.guestUrl);
    expect(fetcher.mock.calls[1][0]).toBe(config.platform.meUrl);
    expect(fetcher.mock.calls[1][1].headers.cookie).toBe('obarito_session=guest-token-0123456789');
    expect(response.status).toBe(503);
    expect(response.headers['set-cookie']).toBeUndefined();
  });

  it('maps password sign-in results without exposing Platform detail', async () => {
    const fetcher = jest.fn().mockResolvedValue({ ok: false, status: 401, json: async () => ({}) });
    const rejected = await request(createApp(fetcher))
      .post('/api/auth/password/login')
      .send({ email: 'a@b.test', password: 'wrong-password' });
    expect(rejected.status).toBe(401);
    expect(rejected.body).toEqual({ code: 'INVALID_CREDENTIALS' });
    expect(JSON.parse(fetcher.mock.calls[0][1].body)).toEqual({
      email: 'a@b.test',
      password: 'wrong-password',
      device: { name: 'OBARITO Web', platform: 'web' },
    });
    const invalid = await request(createApp(fetcher))
      .post('/api/auth/password/register')
      .send({ email: 'a@b.test', password: 'short' });
    expect(invalid.status).toBe(400);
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

  it('discovers the exact account-bound personal action facade', async () => {
    const fetcher = jest.fn().mockResolvedValue({
      ok: true,
      status: 200,
      headers: { get: () => null },
      json: async () => ({
        operations: ['memory.list', 'task.create', 'document.store', 'contribution.draft'],
      }),
    });
    const response = await request(createApp(fetcher))
      .get('/api/platform/personal/capabilities')
      .set('Cookie', 'obarito_session=opaque');

    expect(response.status).toBe(200);
    expect(fetcher).toHaveBeenCalledWith(
      'https://platform.obarito.test/v1/personal/capabilities',
      expect.objectContaining({
        method: 'GET',
        headers: {
          accept: 'application/json',
          cookie: 'obarito_session=opaque',
        },
      }),
    );
  });

  it('executes an allowlisted personal action without actor or credential overrides', async () => {
    const operationId = '123e4567-e89b-12d3-a456-426614174000';
    const fetcher = jest.fn().mockResolvedValue({
      ok: true,
      status: 202,
      headers: { get: () => null },
      json: async () => ({ operationId, status: 'succeeded' }),
    });
    const action = {
      operationId,
      operation: 'task.create',
      arguments: { title: 'Follow up' },
    };
    const response = await request(createApp(fetcher))
      .post('/api/platform/personal/actions')
      .set('Cookie', 'obarito_session=opaque')
      .set('Idempotency-Key', 'operation-1-idempotency-key')
      .send(action);

    expect(response.status).toBe(202);
    expect(fetcher).toHaveBeenCalledWith(
      'https://platform.obarito.test/v1/personal/actions',
      expect.objectContaining({
        method: 'POST',
        headers: {
          accept: 'application/json',
          cookie: 'obarito_session=opaque',
          'content-type': 'application/json',
          'idempotency-key': 'operation-1-idempotency-key',
          origin: config.origin,
        },
        body: JSON.stringify(action),
      }),
    );
  });

  it('rejects guest, unkeyed and forged personal actions without upstream calls', async () => {
    const fetcher = jest.fn();
    const app = createApp(fetcher);
    const action = {
      operationId: '123e4567-e89b-12d3-a456-426614174000',
      operation: 'memory.save',
      arguments: { text: 'private memory' },
    };
    const guest = await request(app)
      .post('/api/platform/personal/actions')
      .set('Cookie', 'obarito_session=guest')
      .set('x-test-kind', 'guest')
      .set('Idempotency-Key', 'operation-1-idempotency-key')
      .send(action);
    const unkeyed = await request(app)
      .post('/api/platform/personal/actions')
      .set('Cookie', 'obarito_session=opaque')
      .send(action);
    const forged = await request(app)
      .post('/api/platform/personal/actions')
      .set('Cookie', 'obarito_session=opaque')
      .set('Idempotency-Key', 'operation-1-idempotency-key')
      .send({ ...action, arguments: { tenantId: 'other-tenant' } });

    expect(guest.status).toBe(401);
    expect(unkeyed.status).toBe(400);
    expect(forged.status).toBe(400);
    expect(fetcher).not.toHaveBeenCalled();
  });

  it('rejects guest access to private Workspace and Economy without an upstream call', async () => {
    const fetcher = jest.fn();
    const app = createApp(fetcher);
    const workspace = await request(app)
      .post('/api/platform/workspace/outputs')
      .set('Cookie', 'obarito_session=guest')
      .set('x-test-kind', 'guest')
      .send({ name: 'private.md' });
    const economy = await request(app)
      .get('/api/platform/economy')
      .set('Cookie', 'obarito_session=guest')
      .set('x-test-kind', 'guest');
    expect(workspace.status).toBe(401);
    expect(economy.status).toBe(401);
    expect(fetcher).not.toHaveBeenCalled();
  });

  it('denies guest utilization history and preserves account-only upstream access', async () => {
    const fetcher = jest.fn().mockResolvedValue({
      ok: true,
      status: 200,
      headers: { get: () => null },
      json: async () => ({ items: [], total: 0 }),
    });
    const guest = await request(createApp(fetcher))
      .get('/api/platform/contributor/utilization')
      .set('Cookie', 'obarito_session=guest')
      .set('x-test-kind', 'guest');
    expect(guest.status).toBe(401);
    expect(fetcher).not.toHaveBeenCalled();

    await request(createApp(fetcher))
      .get('/api/platform/contributor/utilization')
      .set('Cookie', 'obarito_session=account')
      .expect(200);
    expect(fetcher).toHaveBeenCalledWith(
      'https://platform.obarito.test/v1/contributor/utilization',
      expect.objectContaining({
        headers: expect.objectContaining({
          cookie: 'obarito_session=account',
        }),
      }),
    );
  });

  it('allows guest Search only in public scope', async () => {
    const fetcher = jest.fn().mockResolvedValue({
      ok: true,
      status: 200,
      headers: { get: () => null },
      json: async () => ({ items: [] }),
    });
    const body = {
      query: 'public clinics',
      scope: 'tenant',
      languages: [],
      limit: 5,
      cursor: null,
      filters: {},
    };
    const response = await request(createApp(fetcher))
      .post('/api/platform/search')
      .set('Cookie', 'obarito_session=guest')
      .set('x-test-kind', 'guest')
      .send(body);
    expect(response.status).toBe(403);
    expect(fetcher).not.toHaveBeenCalled();

    await request(createApp(fetcher))
      .post('/api/platform/search')
      .set('Cookie', 'obarito_session=guest')
      .set('x-test-kind', 'guest')
      .send({ ...body, scope: 'public' })
      .expect(200);
    expect(JSON.parse(fetcher.mock.calls[0][1].body).scope).toBe('public');
  });

  it('clears the local cookie when logout reaches an already-ended session', async () => {
    const fetcher = jest.fn().mockResolvedValue({ ok: false, status: 401 });
    const response = await request(createApp(fetcher))
      .post('/api/auth/logout')
      .set('Cookie', 'obarito_session=stale');
    expect(response.status).toBe(204);
    expect(response.headers['set-cookie'][0]).toContain('obarito_session=');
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
