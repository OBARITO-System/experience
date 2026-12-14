jest.mock(
  '@librechat/api',
  () => ({
    isEnabled: (value) => value === 'true',
    createOpenIDUser: jest.fn(),
    getBalanceConfig: jest.fn(),
  }),
  { virtual: true },
);
jest.mock(
  '@librechat/data-schemas',
  () => ({
    getTenantId: jest.fn(() => 'tenant-1'),
  }),
  { virtual: true },
);
jest.mock('~/models', () => ({
  createUserIfAbsent: jest.fn(),
  findBalanceByUser: jest.fn(),
  findUser: jest.fn(),
}));
jest.mock('~/server/services/Config', () => ({ getAppConfig: jest.fn() }));

const { createOpenIDUser } = require('@librechat/api');
const { provision } = require('./provision');

describe('OBARITO subject provisioning', () => {
  const original = process.env.OBARITO_EXPERIENCE_ENABLED;
  afterEach(() => {
    jest.clearAllMocks();
    if (original === undefined) delete process.env.OBARITO_EXPERIENCE_ENABLED;
    else process.env.OBARITO_EXPERIENCE_ENABLED = original;
  });

  it('does not provision upstream or trust a mismatched delegated tenant', async () => {
    delete process.env.OBARITO_EXPERIENCE_ENABLED;
    await expect(
      provision({ payload: { sub: 'subject-1', tenantId: 'tenant-1' }, openidIssuer: 'issuer' }),
    ).resolves.toBeUndefined();
    process.env.OBARITO_EXPERIENCE_ENABLED = 'true';
    await expect(
      provision({ payload: { sub: 'subject-1', tenantId: 'tenant-2' }, openidIssuer: 'issuer' }),
    ).resolves.toBeUndefined();
    expect(createOpenIDUser).not.toHaveBeenCalled();
  });

  it('creates a mapping by verified subject without email fallback', async () => {
    process.env.OBARITO_EXPERIENCE_ENABLED = 'true';
    createOpenIDUser.mockResolvedValue({ user: { id: 'mapped' }, created: true });
    await expect(
      provision({
        payload: {
          sub: 'subject-1',
          tenantId: 'tenant-1',
          preferred_username: 'person',
          name: 'Person',
          email: 'untrusted@example.test',
        },
        openidIssuer: 'issuer',
      }),
    ).resolves.toEqual({ id: 'mapped' });
    expect(createOpenIDUser).toHaveBeenCalledWith(
      expect.objectContaining({
        lookup: expect.objectContaining({
          openidId: 'subject-1',
          openidIssuer: 'issuer',
        }),
        profile: expect.objectContaining({
          openidId: 'subject-1',
          username: 'person',
          emailVerified: false,
        }),
      }),
    );
    expect(createOpenIDUser.mock.calls[0][0].profile).not.toHaveProperty('email');
  });
});
