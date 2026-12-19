jest.mock(
  '@librechat/api',
  () => ({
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

  it('preserves upstream authentication when disabled', () => {
    delete process.env.OBARITO_EXPERIENCE_ENABLED;
    expect(obarito.requirePlatform({}, {}, jest.fn())).toBe(false);
    expect(obarito.optionalPlatform({}, {}, jest.fn())).toBe(false);
  });

  it('requires a Platform session without invoking upstream JWT auth', () => {
    process.env.OBARITO_EXPERIENCE_ENABLED = 'true';
    const res = { status: jest.fn().mockReturnThis(), json: jest.fn() };
    expect(obarito.requirePlatform({}, res, jest.fn())).toBe(true);
    expect(res.status).toHaveBeenCalledWith(401);
  });

  it('continues an actor validated by the Platform cookie adapter', () => {
    process.env.OBARITO_EXPERIENCE_ENABLED = 'true';
    const next = jest.fn();
    const req = { user: { id: 'user-1' }, obaritoActor: {}, authStrategy: 'platform' };
    expect(obarito.requirePlatform(req, {}, next)).toBe(true);
    expect(next).toHaveBeenCalled();
  });
});
