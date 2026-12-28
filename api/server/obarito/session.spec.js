jest.mock('@librechat/api', () => ({
  tenantContextMiddleware: (req, _res, next) => next(),
}));
jest.mock('librechat-data-provider', () => ({ SystemRoles: { USER: 'USER' } }));

const created = {
  _id: { toString: () => 'mongo-user' },
  id: 'mongo-user',
  provider: 'platform',
  idOnTheSource: 'identity-1',
  tenantId: 'tenant-1',
};
const mockFindUser = jest.fn();
const mockCreateUserIfAbsent = jest.fn();
jest.mock('~/models', () => ({
  findUser: (...args) => mockFindUser(...args),
  createUserIfAbsent: (...args) => mockCreateUserIfAbsent(...args),
}));

const { createSessionMiddleware, parseActor, stripIdentityHeaders } = require('./session');
const express = require('express');
const request = require('supertest');

const config = {
  platform: {
    origin: 'https://platform.obarito.test',
    guestUrl: 'https://platform.obarito.test/v1/auth/guest',
    meUrl: 'https://platform.obarito.test/v1/me',
    timeoutMs: 1000,
  },
};

const actor = {
  id: 'identity-1',
  tenantId: 'tenant-1',
  accountId: 'account-1',
  displayName: 'Test Person',
  locale: 'en',
  status: 'active',
  version: 1,
  scopes: ['inference:answer'],
  createdAt: '2026-01-01T00:00:00Z',
  updatedAt: '2026-01-01T00:00:00Z',
};

describe('OBARITO Platform session', () => {
  beforeEach(() => {
    mockFindUser.mockReset();
    mockCreateUserIfAbsent.mockReset();
    mockFindUser.mockResolvedValue(created);
  });

  it('accepts only the server session actor and strips client identity headers', () => {
    expect(parseActor(actor)).toEqual({
      kind: 'passkey',
      identityId: actor.id,
      tenantId: actor.tenantId,
      accountId: actor.accountId,
      displayName: actor.displayName,
      locale: actor.locale,
      status: actor.status,
      version: actor.version,
      scopes: actor.scopes,
    });
    expect(parseActor({ ...actor, tenantId: undefined })).toBeUndefined();
    expect(parseActor({ ...actor, scopes: undefined })).toBeUndefined();
    const headers = { 'x-tenant-id': 'forged', cookie: 'other=value' };
    stripIdentityHeaders(headers);
    expect(headers).toEqual({ cookie: 'other=value' });
  });

  it('validates the Platform cookie and projects a tenant-scoped user', async () => {
    const fetcher = jest.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => actor,
    });
    const middleware = createSessionMiddleware({ config, fetcher });
    const req = {
      headers: { cookie: 'obarito_session=server-cookie', 'x-tenant-id': 'forged' },
    };
    const res = { status: jest.fn().mockReturnThis(), json: jest.fn() };
    await middleware(req, res, (error) => {
      expect(error).toBeUndefined();
    });
    await new Promise((resolve) => setImmediate(resolve));
    expect(fetcher).toHaveBeenCalledWith(
      config.platform.meUrl,
      expect.objectContaining({
        headers: { accept: 'application/json', cookie: 'obarito_session=server-cookie' },
      }),
    );
    expect(req.obaritoActor).toMatchObject({ identityId: actor.id, tenantId: actor.tenantId });
    expect(mockFindUser).toHaveBeenCalledWith({
      provider: 'platform',
      idOnTheSource: actor.id,
      tenantId: actor.tenantId,
    });
    expect(req.user.id).toBe('mongo-user');
    expect(req.user.email).toBe('');
    expect(req.authStrategy).toBe('platform');
    expect(req.headers).not.toHaveProperty('x-tenant-id');
  });

  it('provisions by Platform subject without trusting email or client identity', async () => {
    mockFindUser.mockResolvedValueOnce(null).mockResolvedValueOnce(created);
    mockCreateUserIfAbsent.mockResolvedValue({ ok: true, value: created });
    const middleware = createSessionMiddleware({
      config,
      fetcher: jest.fn().mockResolvedValue({
        ok: true,
        status: 200,
        json: async () => actor,
      }),
    });
    await middleware(
      { headers: { cookie: 'obarito_session=server-cookie' } },
      { status: jest.fn().mockReturnThis(), json: jest.fn() },
      jest.fn(),
    );
    await new Promise((resolve) => setImmediate(resolve));
    expect(mockCreateUserIfAbsent).toHaveBeenCalledWith(
      expect.objectContaining({
        provider: 'platform',
        idOnTheSource: actor.id,
        tenantId: actor.tenantId,
        email: expect.stringMatching(/@experience\.obarito\.invalid$/),
      }),
    );
  });

  it('accepts the server-resolved Platform session on the internal endpoint call', async () => {
    const fetcher = jest.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => actor,
    });
    const middleware = createSessionMiddleware({ config, fetcher });
    const req = { headers: { authorization: 'Bearer internal-session' } };
    await middleware(req, { status: jest.fn().mockReturnThis(), json: jest.fn() }, jest.fn());
    await new Promise((resolve) => setImmediate(resolve));
    expect(fetcher).toHaveBeenCalledWith(
      config.platform.meUrl,
      expect.objectContaining({
        headers: { accept: 'application/json', cookie: 'obarito_session=internal-session' },
      }),
    );
  });

  it('continues unauthenticated and clears a session Platform rejects', async () => {
    const middleware = createSessionMiddleware({
      config,
      fetcher: jest.fn().mockResolvedValue({ ok: false, status: 401 }),
    });
    const res = { status: jest.fn().mockReturnThis(), json: jest.fn() };
    const res2 = { ...res, clearCookie: jest.fn() };
    const next = jest.fn();
    const req = { headers: { cookie: 'obarito_session=bad' } };
    await middleware(req, res2, next);
    expect(res2.clearCookie).toHaveBeenCalledWith('obarito_session', { path: '/' });
    expect(next).toHaveBeenCalledWith();
    expect(req.user).toBeUndefined();
    expect(req.obaritoStaleSession).toBe(true);
  });

  it('forwards a bounded renewed Platform cookie without its upstream domain', async () => {
    const middleware = createSessionMiddleware({
      config,
      fetcher: jest.fn().mockResolvedValue({
        ok: true,
        status: 200,
        headers: {
          getSetCookie: () => [
            'obarito_session=renewed-session-token-0123456789; Path=/; HttpOnly; Domain=platform.test',
          ],
        },
        json: async () => actor,
      }),
    });
    const req = { headers: { cookie: 'obarito_session=old-session-token-0123456789' } };
    const res = {
      append: jest.fn(),
      status: jest.fn().mockReturnThis(),
      json: jest.fn(),
    };
    await middleware(req, res, jest.fn());
    await new Promise((resolve) => setImmediate(resolve));
    expect(res.append).toHaveBeenCalledWith(
      'Set-Cookie',
      'obarito_session=renewed-session-token-0123456789; Path=/; HttpOnly',
    );
  });

  it('creates and binds a guest session for readiness and the first chat POST', async () => {
    const fetcher = jest.fn(async (url, options) => {
      if (url === config.platform.guestUrl) {
        const number = fetcher.mock.calls.filter(
          ([called]) => called === config.platform.guestUrl,
        ).length;
        return {
          ok: true,
          status: 201,
          headers: {
            getSetCookie: () => [
              `obarito_session=guest-${number}; Path=/; HttpOnly; SameSite=Strict; Domain=platform.test`,
            ],
          },
        };
      }
      expect(url).toBe(config.platform.meUrl);
      expect(options.headers.cookie).toMatch(/^obarito_session=guest-/);
      return { ok: true, status: 200, json: async () => ({ ...actor, kind: 'guest' }) };
    });
    const app = express();
    app.use(express.json());
    app.use('/api', createSessionMiddleware({ config, fetcher }));
    app.get('/api/obarito/v1/status', (req, res) =>
      res.json({
        configured: true,
        streaming: true,
        ready: req.obaritoActor?.kind === 'guest',
      }),
    );
    app.post('/api/obarito/v1/chat/completions', (req, res) =>
      res.json({
        actorId: req.obaritoActor?.identityId,
        conversationId: req.get('x-conversation-id'),
        body: req.body,
        session: req.headers.cookie,
      }),
    );

    const readiness = await request(app).get('/api/obarito/v1/status');
    expect(readiness.status).toBe(200);
    expect(readiness.body).toEqual({ configured: true, streaming: true, ready: true });
    expect(readiness.headers['set-cookie'][0]).toContain('obarito_session=guest-1');
    expect(readiness.headers['set-cookie'][0]).not.toContain('Domain=');

    const payload = {
      model: 'obarito-primary',
      messages: [{ role: 'user', content: 'First message' }],
    };
    const first = await request(app)
      .post('/api/obarito/v1/chat/completions')
      .set('x-conversation-id', 'conversation-1')
      .set('x-tenant-id', 'forged')
      .send(payload);
    expect(first.status).toBe(200);
    expect(first.headers['set-cookie'][0]).toContain('obarito_session=guest-2');
    expect(first.body).toEqual({
      actorId: actor.id,
      conversationId: 'conversation-1',
      body: payload,
      session: 'obarito_session=guest-2',
    });

    const repeated = await request(app)
      .post('/api/obarito/v1/chat/completions')
      .set('Cookie', 'obarito_session=guest-2')
      .set('x-conversation-id', 'conversation-1')
      .send(payload);
    expect(repeated.status).toBe(200);
    expect(repeated.body.session).toBe('obarito_session=guest-2');
    expect(fetcher.mock.calls.filter(([url]) => url === config.platform.guestUrl)).toHaveLength(2);
    expect(fetcher.mock.calls.filter(([url]) => url === config.platform.meUrl)).toHaveLength(3);
  });

  it('treats an inactive Platform identity as signed out', async () => {
    const middleware = createSessionMiddleware({
      config,
      fetcher: jest.fn().mockResolvedValue({
        ok: true,
        status: 200,
        json: async () => ({ ...actor, status: 'disabled' }),
      }),
    });
    const res = { status: jest.fn().mockReturnThis(), json: jest.fn() };
    const res2 = { ...res, clearCookie: jest.fn() };
    const req = { headers: { cookie: 'obarito_session=revoked' } };
    await middleware(req, res2, jest.fn());
    expect(res2.clearCookie).toHaveBeenCalled();
    expect(req.user).toBeUndefined();
  });
});
