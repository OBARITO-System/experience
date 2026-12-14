const {
  createConfigAdapter,
  getExperienceConfig,
  restrictInterface,
  validateAppConfig,
} = require('./config');

const env = {
  OBARITO_EXPERIENCE_ENABLED: 'true',
  OBARITO_GATEWAY_ORIGIN: 'https://gateway.obarito.test',
  OBARITO_PLATFORM_ORIGIN: 'https://platform.obarito.test',
  OBARITO_MODEL_ID: 'obarito-primary',
  OPENID_ISSUER: 'https://identity.obarito.test',
  OPENID_AUDIENCE: 'obarito-experience',
  OPENID_CLIENT_ID: 'experience-client',
  OPENID_CLIENT_SECRET: 'secret',
  OPENID_SESSION_SECRET: 'session-secret',
  OPENID_REUSE_TOKENS: 'true',
  TRUST_TENANT_HEADER: 'true',
  ALLOW_SOCIAL_LOGIN: 'true',
  ALLOW_EMAIL_LOGIN: 'false',
  ALLOW_REGISTRATION: 'false',
};

describe('OBARITO config', () => {
  it('keeps upstream behavior when disabled', () => {
    expect(getExperienceConfig({})).toBeUndefined();
  });

  it('fails closed when a local identity path remains enabled', () => {
    expect(() => getExperienceConfig({ ...env, ALLOW_EMAIL_LOGIN: 'true' })).toThrow(
      'ALLOW_EMAIL_LOGIN must be false',
    );
    expect(() => getExperienceConfig({ ...env, ALLOW_REGISTRATION: 'true' })).toThrow(
      'ALLOW_REGISTRATION must be false',
    );
    expect(() => getExperienceConfig({ ...env, TRUST_TENANT_HEADER: 'false' })).toThrow(
      'TRUST_TENANT_HEADER must be true',
    );
  });

  it('keeps credentials and internal gateway routes out of the public projection', () => {
    const config = getExperienceConfig(env);
    expect(config.gateway.runUrl).toBe('https://gateway.obarito.test/v1/inference/runs');
    expect(config.gateway.manifestUrl).toBe(
      'https://gateway.obarito.test/v1/models/obarito-primary',
    );
    expect(JSON.stringify(config.public)).not.toMatch(/gateway|secret|model/i);
    expect(config.public.links.privacy).toBe('https://platform.obarito.test/privacy');
  });

  it('forces a single non-privileged interface', () => {
    const config = getExperienceConfig(env);
    expect(
      restrictInterface(
        { modelSelect: true, parameters: true, agents: true, runCode: true },
        config,
      ),
    ).toMatchObject({
      logo: { url: '/obarito/mark.svg' },
      modelSelect: false,
      parameters: false,
      agents: false,
      remoteAgents: false,
      mcpServers: { use: false, create: false },
      runCode: false,
      webSearch: false,
      defaultPinnedTools: [],
    });
  });

  it('projects Platform-owned account and policy links into startup config', () => {
    const config = getExperienceConfig(env);
    const adapter = createConfigAdapter(config);
    expect(adapter.preLogin({ appTitle: 'LibreChat' })).toMatchObject({
      appTitle: 'OBARITO',
      emailLoginEnabled: false,
      registrationEnabled: false,
      passkeyLoginEnabled: false,
      twoFactorAuthenticationRequired: false,
    });
    expect(
      adapter.postLogin({
        allowAccountDeletion: true,
        allowNameChange: true,
        allowEmailChange: true,
        adminPanelURL: 'https://admin.example',
      }),
    ).toMatchObject({
      allowAccountDeletion: false,
      allowNameChange: false,
      allowEmailChange: false,
      customFooter: 'OBARITO',
      helpAndFaqURL: 'https://platform.obarito.test/about',
    });
  });

  it('requires exactly one enforced endpoint and model spec', () => {
    const config = getExperienceConfig(env);
    const valid = {
      endpoints: {
        custom: [
          {
            name: 'OBARITO',
            baseURL: 'https://experience.obarito.test/api/obarito/v1',
            models: { default: ['obarito-primary'], fetch: false },
          },
        ],
      },
      modelSpecs: {
        enforce: true,
        list: [
          {
            name: 'obarito',
            default: true,
            preset: { endpoint: 'OBARITO', model: 'obarito-primary' },
          },
        ],
      },
    };
    expect(() => validateAppConfig(valid, config)).not.toThrow();
    expect(() => validateAppConfig({ ...valid, endpoints: { custom: [] } }, config)).toThrow(
      'exactly one custom endpoint',
    );
  });
});
