const jwt = require('jsonwebtoken');
const { decodeContext, requireIdentity } = require('./identity');

const config = {
  identity: {
    issuer: 'https://identity.obarito.test',
    audience: 'obarito-experience',
  },
};

const claims = {
  sub: 'subject-1',
  tenantId: 'tenant-1',
  sessionId: 'session-1',
  deviceId: 'device-1',
  scopes: ['chat:use'],
  authTime: 1_800_000_000,
  iss: config.identity.issuer,
  aud: config.identity.audience,
  iat: 1_800_000_000,
  exp: 4_000_000_000,
  jti: 'token-1',
};

const request = (token, overrides = {}) => ({
  get: (key) => {
    if (key.toLowerCase() === 'authorization') return `Bearer ${token}`;
    if (key.toLowerCase() === 'x-tenant-id') return claims.tenantId;
    return undefined;
  },
  authStrategy: 'openidJwt',
  user: { openidId: claims.sub, tenantId: claims.tenantId },
  ...overrides,
});

describe('OBARITO identity', () => {
  it('accepts the exact narrow delegated context', () => {
    const token = jwt.sign(claims, 'secret');
    expect(decodeContext(token)).toEqual(claims);
  });

  it('accepts an allowlisted audience array without exposing other audiences', () => {
    const token = jwt.sign({ ...claims, aud: ['other', claims.aud] }, 'secret');
    expect(decodeContext(token).aud).toEqual(['other', claims.aud]);
  });

  it('rejects malformed and extra executable identity values', () => {
    expect(() => decodeContext(jwt.sign({ ...claims, sessionId: null }, 'secret'))).toThrow();
    expect(() => decodeContext(jwt.sign({ ...claims, scopes: ['ok', {}] }, 'secret'))).toThrow();
  });

  it('requires the verified OpenID strategy and matching subject/tenant', () => {
    const token = jwt.sign(claims, 'secret');
    const middleware = requireIdentity(config);
    const next = jest.fn();
    const local = { status: jest.fn().mockReturnThis(), json: jest.fn() };
    middleware(request(token, { authStrategy: 'jwt' }), local, next);
    expect(local.status).toHaveBeenCalledWith(401);
    expect(next).not.toHaveBeenCalled();

    const mismatch = { status: jest.fn().mockReturnThis(), json: jest.fn() };
    middleware(
      request(token, { user: { openidId: 'other', tenantId: claims.tenantId } }),
      mismatch,
      next,
    );
    expect(mismatch.status).toHaveBeenCalledWith(403);
  });

  it('requires gateway-owned tenant context on every request', () => {
    const token = jwt.sign(claims, 'secret');
    const response = { status: jest.fn().mockReturnThis(), json: jest.fn() };
    requireIdentity(config)(request(token, { get: () => `Bearer ${token}` }), response, jest.fn());
    expect(response.status).toHaveBeenCalledWith(403);
  });

  it('attaches only the delegated context to the request', () => {
    const token = jwt.sign({ ...claims, role: 'admin', script: '<script />' }, 'secret');
    const req = request(token);
    const next = jest.fn();
    requireIdentity(config)(req, {}, next);
    expect(req.obaritoIdentity).toEqual(claims);
    expect(req.obaritoIdentity).not.toHaveProperty('role');
  });
});
