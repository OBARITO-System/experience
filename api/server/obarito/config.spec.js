const {
  createConfigAdapter,
  getExperienceConfig,
  restrictInterface,
  validateAppConfig,
} = require('./config');

const env = {
  OBARITO_EXPERIENCE_ENABLED: 'true',
  OBARITO_EXPERIENCE_INTERNAL_ORIGIN: 'https://experience-internal.obarito.test',
  OBARITO_GATEWAY_ORIGIN: 'https://gateway.obarito.test',
  OBARITO_PLATFORM_ORIGIN: 'https://platform.obarito.test',
  OBARITO_KNOWLEDGE_ORIGIN: 'https://knowledge.obarito.test',
  DOMAIN_SERVER: 'https://experience.obarito.test',
  OBARITO_MODEL_ID: 'obarito-primary',
  OBARITO_MODEL_DIGEST: `sha256:${'a'.repeat(64)}`,
  TRUST_TENANT_HEADER: 'false',
  ALLOW_EMAIL_LOGIN: 'false',
  ALLOW_REGISTRATION: 'false',
};

describe('OBARITO config', () => {
  it('uses a bounded 10-second projection retry default', () => {
    const config = getExperienceConfig({
      ...env,
      OBARITO_KNOWLEDGE_CONTRIBUTOR_TOKEN: 'knowledge-service-token-0123456789',
    });
    expect(config.knowledge.searchProjectionRetries).toBe(20);
    expect(config.knowledge.searchProjectionDelayMs).toBe(500);

    expect(() =>
      getExperienceConfig({
        ...env,
        OBARITO_KNOWLEDGE_CONTRIBUTOR_TOKEN: 'knowledge-service-token-0123456789',
        OBARITO_SEARCH_PROJECTION_RETRIES: '31',
      }),
    ).toThrow();
  });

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
    expect(() => getExperienceConfig({ ...env, TRUST_TENANT_HEADER: 'true' })).toThrow(
      'TRUST_TENANT_HEADER must be false',
    );
  });

  it('keeps credentials and internal gateway routes out of the public projection', () => {
    const config = getExperienceConfig(env);
    expect(config.gateway.runUrl).toBe('https://gateway.obarito.test/v1/inference/runs');
    expect(config.gateway.manifestUrl).toBe(
      'https://gateway.obarito.test/v1/models/obarito-primary',
    );
    expect(config.internalOrigin).toBe('https://experience-internal.obarito.test');
    expect(JSON.stringify(config.public)).not.toMatch(/gateway|secret|model/i);
    expect(config.public.links.privacy).toBe(
      'https://experience.obarito.test/obarito/privacy.html',
    );
    expect(config.public.links).toMatchObject({
      about: 'https://briefing.redfortops.com/',
      contact: 'https://redfortops.com/contact',
      feedback: 'https://experience.obarito.test/obarito/feedback.html',
      report: 'https://experience.obarito.test/obarito/report.html',
      terms: 'https://experience.obarito.test/obarito/terms.html',
    });
    expect(JSON.stringify(config.public.links)).not.toMatch(/platform\.obarito/);
    expect(config.public.auth.oidc).toBeNull();
    expect(config.platform.meUrl).toBe('https://platform.obarito.test/v1/me');
    expect(config.knowledge.origin).toBe('https://knowledge.obarito.test');
  });

  it('publishes Google sign-in only from the configured issuer', () => {
    const config = getExperienceConfig({
      ...env,
      OPENID_ISSUER: 'https://accounts.google.com',
      OPENID_CLIENT_ID: 'client',
    });
    expect(config.public.auth.oidc).toEqual({ label: 'Continue with Google', provider: 'google' });
    expect(config.oidc.redirectUri).toBe('https://experience.obarito.test/oauth/openid/callback');
    expect(JSON.stringify(config.public)).not.toMatch(/client/);
  });

  it('forces a single non-privileged interface', () => {
    const config = getExperienceConfig(env);
    expect(
      restrictInterface(
        { modelSelect: true, parameters: true, agents: true, runCode: true },
        config,
      ),
    ).toMatchObject({
      logo: { url: '/obarito/logo.svg' },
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
      passkeyLoginEnabled: true,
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
      helpAndFaqURL: 'https://briefing.redfortops.com/',
    });
    expect(adapter.postLogin({})).not.toHaveProperty('customFooter');
  });

  it('requires exactly one enforced endpoint and model spec', () => {
    const config = getExperienceConfig(env);
    const valid = {
      endpoints: {
        custom: [
          {
            name: 'OBARITO',
            baseURL: 'https://experience-internal.obarito.test/api/obarito/v1',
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
    expect(() =>
      validateAppConfig(
        {
          ...valid,
          endpoints: {
            custom: [
              {
                ...valid.endpoints.custom[0],
                baseURL: 'https://experience.obarito.test/api/obarito/v1',
              },
            ],
          },
        },
        config,
      ),
    ).toThrow('endpoint does not match the bridge');
  });

  it('requires a dedicated internal Experience origin', () => {
    const { OBARITO_EXPERIENCE_INTERNAL_ORIGIN: _origin, ...missing } = env;
    expect(() => getExperienceConfig(missing)).toThrow(
      'OBARITO_EXPERIENCE_INTERNAL_ORIGIN is required',
    );
    expect(() =>
      getExperienceConfig({
        ...env,
        OBARITO_EXPERIENCE_INTERNAL_ORIGIN: env.DOMAIN_SERVER,
      }),
    ).toThrow('OBARITO_EXPERIENCE_INTERNAL_ORIGIN must differ from DOMAIN_SERVER');
  });

  it('keeps LiveKit credentials with Intelligence when voice is enabled', () => {
    const voice = getExperienceConfig({
      ...env,
      OBARITO_VOICE_ENABLED: 'true',
      LIVEKIT_WORKER_SECRET: 'w'.repeat(32),
    }).voice;
    expect(voice).toEqual({
      workerSecret: 'w'.repeat(32),
      tokenTtl: '5m',
    });
    expect(() =>
      getExperienceConfig({
        ...env,
        OBARITO_VOICE_ENABLED: 'true',
        LIVEKIT_API_KEY: 'unused',
        LIVEKIT_API_SECRET: 'unused',
      }),
    ).toThrow('LIVEKIT_WORKER_SECRET is required');
  });
});

it('only accepts exact internal endpoints on an opted-in Compose network', () => {
  const internal = {
    ...env,
    OBARITO_EXPERIENCE_INTERNAL_ORIGIN: 'http://experience:3080',
    OBARITO_GATEWAY_ORIGIN: 'http://intelligence:3000',
    OBARITO_PLATFORM_ORIGIN: 'http://platform:3000',
    OBARITO_KNOWLEDGE_ORIGIN: 'http://knowledge:3010',
  };
  expect(() => getExperienceConfig(internal)).toThrow('must be an origin');
  const enabled = { ...internal, OBARITO_COMPOSE_NETWORK: 'true' };
  expect(getExperienceConfig(enabled).gateway.origin).toBe(internal.OBARITO_GATEWAY_ORIGIN);
  expect(getExperienceConfig(enabled).internalOrigin).toBe(
    internal.OBARITO_EXPERIENCE_INTERNAL_ORIGIN,
  );
  for (const override of [
    { OBARITO_EXPERIENCE_INTERNAL_ORIGIN: internal.OBARITO_GATEWAY_ORIGIN },
    { OBARITO_EXPERIENCE_INTERNAL_ORIGIN: 'http://experience:3081' },
    { DOMAIN_SERVER: internal.OBARITO_GATEWAY_ORIGIN },
    { OBARITO_PLATFORM_ORIGIN: internal.OBARITO_GATEWAY_ORIGIN },
    { OBARITO_GATEWAY_ORIGIN: 'http://intelligence:3001' },
    { OBARITO_KNOWLEDGE_ORIGIN: 'http://knowledge:3010/path' },
    { ALLOW_EMAIL_LOGIN: 'true' },
  ]) {
    expect(() => getExperienceConfig({ ...enabled, ...override })).toThrow();
  }
});
