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

  it('rejects direct OAuth navigation in canonical-gateway mode', () => {
    const response = { status: jest.fn().mockReturnThis(), json: jest.fn() };
    denyDirectOAuth({}, response);
    expect(response.status).toHaveBeenCalledWith(404);
    expect(response.json).toHaveBeenCalledWith({
      code: 'EXPERIENCE_CANONICAL_SIGN_IN_REQUIRED',
    });
  });
});
