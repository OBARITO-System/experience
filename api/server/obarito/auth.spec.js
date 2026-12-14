jest.mock(
  '@librechat/api',
  () => ({
    isEnabled: (value) => value === 'true',
    tenantContextMiddleware: (_req, _res, next) => next(),
  }),
  { virtual: true },
);
const obarito = require('./auth');

describe('OBARITO auth selection', () => {
  const original = process.env.OBARITO_EXPERIENCE_ENABLED;
  afterEach(() => {
    if (original === undefined) delete process.env.OBARITO_EXPERIENCE_ENABLED;
    else process.env.OBARITO_EXPERIENCE_ENABLED = original;
  });

  it('preserves upstream strategy selection when disabled', () => {
    delete process.env.OBARITO_EXPERIENCE_ENABLED;
    expect(obarito.strategies(['openidJwt', 'jwt'])).toEqual(['openidJwt', 'jwt']);
    expect(obarito.useOpenId(false)).toBe(false);
    expect(obarito.matchesReuseUser('one', 'two')).toBe(false);
  });

  it('forbids local JWT fallback and permits a cookie-less delegated bearer', () => {
    process.env.OBARITO_EXPERIENCE_ENABLED = 'true';
    expect(obarito.strategies(['jwt'])).toEqual(['openidJwt']);
    expect(obarito.useOpenId(false)).toBe(true);
    expect(obarito.matchesReuseUser('one', undefined)).toBe(true);
    expect(obarito.matchesReuseUser('one', 'two')).toBe(false);
  });
});
