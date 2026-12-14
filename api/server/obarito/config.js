const DEFAULT_MAX_CONTEXT_CHARS = 40000;
const DEFAULT_INFERENCE_TIMEOUT_MS = 300000;
const DEFAULT_MAX_OUTPUT_TOKENS = 4096;
const DEFAULT_MAX_STREAM_BYTES = 2 * 1024 * 1024;
const PLATFORM_PATHS = {
  signIn: '/sign-in',
  createAccount: '/create-account',
  account: '/account',
  voice: '/voice',
  about: '/about',
  contact: '/contact',
  feedback: '/feedback',
  report: '/report',
  privacy: '/privacy',
  terms: '/terms',
};

const trueValues = new Set(['1', 'true']);

const isTrue = (value) =>
  trueValues.has(
    String(value ?? '')
      .trim()
      .toLowerCase(),
  );

const required = (env, key) => {
  const value = env[key]?.trim();
  if (!value) {
    throw new Error(`Invalid OBARITO experience config: ${key} is required`);
  }
  return value;
};

const parseOrigin = (env, key) => {
  const value = required(env, key);
  let url;
  try {
    url = new URL(value);
  } catch {
    throw new Error(`Invalid OBARITO experience config: ${key} must be a URL`);
  }
  const local = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
  if (
    (url.protocol !== 'https:' && !(url.protocol === 'http:' && local)) ||
    url.username ||
    url.password ||
    url.search ||
    url.hash ||
    url.pathname !== '/'
  ) {
    throw new Error(`Invalid OBARITO experience config: ${key} must be an origin`);
  }
  return url.origin;
};

const parseModel = (env) => {
  const value = required(env, 'OBARITO_MODEL_ID');
  if (!/^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/.test(value)) {
    throw new Error('Invalid OBARITO experience config: OBARITO_MODEL_ID is invalid');
  }
  return value;
};

const parseLimit = (env) => {
  const raw = env.OBARITO_MAX_CONTEXT_CHARS?.trim();
  if (!raw) {
    return DEFAULT_MAX_CONTEXT_CHARS;
  }
  const value = Number(raw);
  if (!Number.isSafeInteger(value) || value < 1000 || value > 500000) {
    throw new Error(
      'Invalid OBARITO experience config: OBARITO_MAX_CONTEXT_CHARS must be 1000-500000',
    );
  }
  return value;
};

const parseInteger = (env, key, fallback, min, max) => {
  const raw = env[key]?.trim();
  if (!raw) return fallback;
  const value = Number(raw);
  if (!Number.isSafeInteger(value) || value < min || value > max) {
    throw new Error(`Invalid OBARITO experience config: ${key} must be ${min}-${max}`);
  }
  return value;
};

const assertCanonicalIdentity = (env) => {
  required(env, 'OPENID_ISSUER');
  required(env, 'OPENID_CLIENT_ID');
  required(env, 'OPENID_AUDIENCE');
  required(env, 'OPENID_SESSION_SECRET');
  if (!isTrue(env.OPENID_REUSE_TOKENS)) {
    throw new Error('Invalid OBARITO experience config: OPENID_REUSE_TOKENS must be true');
  }
  if (!isTrue(env.ALLOW_SOCIAL_LOGIN)) {
    throw new Error('Invalid OBARITO experience config: ALLOW_SOCIAL_LOGIN must be true');
  }
  if (!isTrue(env.TRUST_TENANT_HEADER)) {
    throw new Error('Invalid OBARITO experience config: TRUST_TENANT_HEADER must be true');
  }
  if (env.ALLOW_EMAIL_LOGIN?.trim().toLowerCase() !== 'false') {
    throw new Error('Invalid OBARITO experience config: ALLOW_EMAIL_LOGIN must be false');
  }
  if (env.ALLOW_REGISTRATION?.trim().toLowerCase() !== 'false') {
    throw new Error('Invalid OBARITO experience config: ALLOW_REGISTRATION must be false');
  }
  if (!isTrue(env.OPENID_USE_PKCE) && !env.OPENID_CLIENT_SECRET?.trim()) {
    throw new Error(
      'Invalid OBARITO experience config: OPENID_CLIENT_SECRET or OPENID_USE_PKCE is required',
    );
  }
};

const getExperienceConfig = (env = process.env) => {
  if (!isTrue(env.OBARITO_EXPERIENCE_ENABLED)) {
    return undefined;
  }

  assertCanonicalIdentity(env);
  const gatewayOrigin = parseOrigin(env, 'OBARITO_GATEWAY_ORIGIN');
  const platformOrigin = parseOrigin(env, 'OBARITO_PLATFORM_ORIGIN');
  const modelId = parseModel(env);
  const links = Object.fromEntries(
    Object.entries(PLATFORM_PATHS).map(([key, path]) => [key, new URL(path, platformOrigin).href]),
  );

  return {
    gateway: {
      origin: gatewayOrigin,
      runUrl: new URL('/v1/inference/runs', gatewayOrigin).href,
      manifestUrl: new URL(`/v1/models/${encodeURIComponent(modelId)}`, gatewayOrigin).href,
      modelId,
      maxContextChars: parseLimit(env),
      maxOutputTokens: parseInteger(
        env,
        'OBARITO_MAX_OUTPUT_TOKENS',
        DEFAULT_MAX_OUTPUT_TOKENS,
        1,
        32768,
      ),
      timeoutMs: parseInteger(
        env,
        'OBARITO_INFERENCE_TIMEOUT_MS',
        DEFAULT_INFERENCE_TIMEOUT_MS,
        1000,
        900000,
      ),
      maxStreamBytes: parseInteger(
        env,
        'OBARITO_MAX_STREAM_BYTES',
        DEFAULT_MAX_STREAM_BYTES,
        1024,
        16777216,
      ),
    },
    identity: {
      issuer: required(env, 'OPENID_ISSUER').replace(/\/$/, ''),
      audience: required(env, 'OPENID_AUDIENCE'),
    },
    public: {
      name: 'OBARITO',
      voiceEnabled: isTrue(env.OBARITO_VOICE_ENABLED),
      links,
    },
  };
};

const restrictInterface = (value = {}, config) => ({
  ...value,
  logo: { ...value?.logo, url: '/obarito/mark.svg' },
  landingHeading: 'greeting',
  modelSelect: false,
  parameters: false,
  presets: false,
  playground: false,
  multiConvo: false,
  agents: false,
  remoteAgents: false,
  mcpServers: {
    use: false,
    create: false,
    share: false,
    public: false,
    configureObo: false,
  },
  prompts: false,
  projects: false,
  skills: false,
  marketplace: false,
  runCode: false,
  webSearch: false,
  defaultPinnedTools: [],
  privacyPolicy: { externalUrl: config.public.links.privacy, openNewTab: true },
  termsOfService: { externalUrl: config.public.links.terms, openNewTab: true },
});

const validateAppConfig = (value, config) => {
  const endpoint = value?.endpoints?.custom;
  if (!Array.isArray(endpoint) || endpoint.length !== 1) {
    throw new Error('Invalid OBARITO experience config: exactly one custom endpoint is required');
  }
  const [bridge] = endpoint;
  if (
    bridge.name !== 'OBARITO' ||
    !Array.isArray(bridge.models?.default) ||
    bridge.models.default.length !== 1 ||
    bridge.models.default[0] !== config.gateway.modelId ||
    bridge.models.fetch !== false ||
    !bridge.baseURL.endsWith('/api/obarito/v1')
  ) {
    throw new Error('Invalid OBARITO experience config: endpoint does not match the bridge');
  }

  const specs = value?.modelSpecs;
  if (
    specs?.enforce !== true ||
    !Array.isArray(specs.list) ||
    specs.list.length !== 1 ||
    specs.list[0]?.default !== true ||
    specs.list[0]?.preset?.endpoint !== 'OBARITO' ||
    specs.list[0]?.preset?.model !== config.gateway.modelId
  ) {
    throw new Error('Invalid OBARITO experience config: one enforced model spec is required');
  }
};

const createConfigAdapter = (config = getExperienceConfig()) => {
  if (!config) {
    return {
      preLogin: (payload) => payload,
      socialLogins: (value) => value,
      interface: (value) => value,
      validate: () => undefined,
      postLogin: (payload) => payload,
    };
  }
  return {
    preLogin: (payload) => ({
      ...payload,
      appTitle: config.public.name,
      emailLoginEnabled: false,
      registrationEnabled: false,
      socialLoginEnabled: true,
      openidAutoRedirect: false,
      passkeyLoginEnabled: false,
      passwordResetEnabled: false,
      emailEnabled: false,
      twoFactorAuthenticationRequired: false,
      experience: config.public,
    }),
    socialLogins: () => ['openid'],
    interface: (value) => restrictInterface(value, config),
    validate: (value) => validateAppConfig(value, config),
    postLogin: (payload) => ({
      ...payload,
      helpAndFaqURL: config.public.links.about,
      customFooter: config.public.name,
      socialLogins: ['openid'],
      allowAccountDeletion: false,
      allowNameChange: false,
      allowEmailChange: false,
      adminPanelURL: undefined,
    }),
  };
};

module.exports = {
  createConfigAdapter,
  getExperienceConfig,
  restrictInterface,
  validateAppConfig,
};
