const DEFAULT_MAX_CONTEXT_CHARS = 40000;
const DEFAULT_INFERENCE_TIMEOUT_MS = 300000;
const DEFAULT_MAX_OUTPUT_TOKENS = 4096;
const DEFAULT_MAX_INPUT_TOKENS = 16000;
const DEFAULT_MAX_COST_MINOR_UNITS = 0;
const DEFAULT_MAX_STREAM_BYTES = 2 * 1024 * 1024;
const DEFAULT_PLATFORM_TIMEOUT_MS = 5000;
const DEFAULT_SEARCH_PROJECTION_RETRIES = 8;
const DEFAULT_SEARCH_PROJECTION_DELAY_MS = 500;
const DEFAULT_VOICE_TOKEN_TTL = '5m';
const DEFAULT_VOICE_AGENT_NAME = 'obarito-voice';
const EXPERIENCE_PATHS = {
  signIn: '/login',
  createAccount: '/login?mode=create',
  account: '/c/new',
  voice: '/c/new',
  feedback: '/obarito/feedback.html',
  report: '/obarito/report.html',
  privacy: '/obarito/privacy.html',
  terms: '/obarito/terms.html',
};
const PUBLIC_LINKS = {
  about: 'https://briefing.redfortops.com/',
  contact: 'https://redfortops.com/contact',
};

const oidcSettings = (env, experienceOrigin) => {
  const issuer = env.OPENID_ISSUER?.trim();
  const clientId = env.OPENID_CLIENT_ID?.trim();
  if (!issuer || !clientId) return { enabled: false };
  let host = '';
  try {
    host = new URL(issuer).hostname;
  } catch {
    return { enabled: false };
  }
  const google = host === 'accounts.google.com';
  return {
    enabled: true,
    label:
      env.OPENID_BUTTON_LABEL?.trim() ||
      (google ? 'Continue with Google' : 'Continue with single sign-on'),
    provider: google ? 'google' : 'openid',
    scope: env.OPENID_SCOPE?.trim() || 'openid profile email',
    redirectUri: new URL(
      env.OPENID_CALLBACK_URL?.trim() || '/oauth/openid/callback',
      experienceOrigin,
    ).href,
  };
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

const voiceConfig = (env) => {
  if (!isTrue(env.OBARITO_VOICE_ENABLED)) return;
  const url = required(env, 'LIVEKIT_URL');
  const apiKey = required(env, 'LIVEKIT_API_KEY');
  const apiSecret = required(env, 'LIVEKIT_API_SECRET');
  const workerSecret = required(env, 'LIVEKIT_WORKER_SECRET');
  let parsed;
  try {
    parsed = new URL(url);
  } catch {
    throw new Error('Invalid OBARITO experience config: LIVEKIT_URL must be a URL');
  }
  if (
    !['ws:', 'wss:', 'http:', 'https:'].includes(parsed.protocol) ||
    parsed.username ||
    parsed.password ||
    parsed.search ||
    parsed.hash
  ) {
    throw new Error('Invalid OBARITO experience config: LIVEKIT_URL is invalid');
  }
  if (workerSecret.length < 32) {
    throw new Error(
      'Invalid OBARITO experience config: LIVEKIT_WORKER_SECRET must contain at least 32 characters',
    );
  }
  const tokenTtl = env.LIVEKIT_TOKEN_TTL?.trim() || DEFAULT_VOICE_TOKEN_TTL;
  if (!/^\d+(?:s|m|h)$/.test(tokenTtl)) {
    throw new Error('Invalid OBARITO experience config: LIVEKIT_TOKEN_TTL is invalid');
  }
  return {
    url,
    apiKey,
    apiSecret,
    workerSecret,
    agentName: env.LIVEKIT_AGENT_NAME?.trim() || DEFAULT_VOICE_AGENT_NAME,
    tokenTtl,
  };
};

const composeOrigins = {
  OBARITO_EXPERIENCE_INTERNAL_ORIGIN: 'http://experience:3080',
  OBARITO_GATEWAY_ORIGIN: 'http://intelligence:3000',
  OBARITO_PLATFORM_ORIGIN: 'http://platform:3000',
  OBARITO_KNOWLEDGE_ORIGIN: 'http://knowledge:3010',
};

const parseOrigin = (env, key) => {
  const value = required(env, key);
  if (env.OBARITO_COMPOSE_NETWORK === 'true' && value === composeOrigins[key]) {
    return value;
  }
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
  if (isTrue(env.TRUST_TENANT_HEADER)) {
    throw new Error('Invalid OBARITO experience config: TRUST_TENANT_HEADER must be false');
  }
  if (env.ALLOW_EMAIL_LOGIN?.trim().toLowerCase() !== 'false') {
    throw new Error('Invalid OBARITO experience config: ALLOW_EMAIL_LOGIN must be false');
  }
  if (env.ALLOW_REGISTRATION?.trim().toLowerCase() !== 'false') {
    throw new Error('Invalid OBARITO experience config: ALLOW_REGISTRATION must be false');
  }
};

const getExperienceConfig = (env = process.env) => {
  if (!isTrue(env.OBARITO_EXPERIENCE_ENABLED)) {
    return undefined;
  }

  assertCanonicalIdentity(env);
  const gatewayOrigin = parseOrigin(env, 'OBARITO_GATEWAY_ORIGIN');
  const platformOrigin = parseOrigin(env, 'OBARITO_PLATFORM_ORIGIN');
  const knowledgeOrigin = parseOrigin(env, 'OBARITO_KNOWLEDGE_ORIGIN');
  const internalOrigin = parseOrigin(env, 'OBARITO_EXPERIENCE_INTERNAL_ORIGIN');
  const experienceOrigin = parseOrigin(env, 'DOMAIN_SERVER');
  if (internalOrigin === experienceOrigin) {
    throw new Error(
      'Invalid OBARITO experience config: OBARITO_EXPERIENCE_INTERNAL_ORIGIN must differ from DOMAIN_SERVER',
    );
  }
  const modelId = parseModel(env);
  const modelDigest = required(env, 'OBARITO_MODEL_DIGEST');
  if (!/^sha256:[a-f0-9]{64}$/.test(modelDigest)) {
    throw new Error('Invalid OBARITO experience config: OBARITO_MODEL_DIGEST is invalid');
  }
  const links = {
    ...Object.fromEntries(
      Object.entries(EXPERIENCE_PATHS).map(([key, path]) => [
        key,
        new URL(path, experienceOrigin).href,
      ]),
    ),
    ...PUBLIC_LINKS,
  };
  const oidc = oidcSettings(env, experienceOrigin);
  const voice = voiceConfig(env);

  return {
    gateway: {
      origin: gatewayOrigin,
      runUrl: new URL('/v1/inference/runs', gatewayOrigin).href,
      manifestUrl: new URL(`/v1/models/${encodeURIComponent(modelId)}`, gatewayOrigin).href,
      modelId,
      modelDigest,
      maxContextChars: parseLimit(env),
      maxOutputTokens: parseInteger(
        env,
        'OBARITO_MAX_OUTPUT_TOKENS',
        DEFAULT_MAX_OUTPUT_TOKENS,
        1,
        32768,
      ),
      maxInputTokens: parseInteger(
        env,
        'OBARITO_MAX_INPUT_TOKENS',
        DEFAULT_MAX_INPUT_TOKENS,
        1,
        500000,
      ),
      maxCostMinorUnits: parseInteger(
        env,
        'OBARITO_MAX_COST_MINOR_UNITS',
        DEFAULT_MAX_COST_MINOR_UNITS,
        0,
        1000000,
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
      mode: 'platform-session',
    },
    voice,
    origin: experienceOrigin,
    internalOrigin,
    platform: {
      origin: platformOrigin,
      meUrl: new URL('/v1/me', platformOrigin).href,
      passkeyOptionsUrl: new URL('/v1/auth/passkeys/authenticate/options', platformOrigin).href,
      passkeyVerifyUrl: new URL('/v1/auth/passkeys/authenticate/verify', platformOrigin).href,
      guestUrl: new URL('/v1/auth/guest', platformOrigin).href,
      passwordLoginUrl: new URL('/v1/auth/password/login', platformOrigin).href,
      passwordRegisterUrl: new URL('/v1/auth/password/register', platformOrigin).href,
      oidcExchangeUrl: new URL('/v1/auth/oidc/exchange', platformOrigin).href,
      consentsUrl: new URL('/v1/consents', platformOrigin).href,
      memoryUrl: new URL('/v1/workspace/memory', platformOrigin).href,
      searchUrl: new URL('/v1/search', platformOrigin).href,
      contributorUrl: new URL('/v1/contributor', platformOrigin).href,
      sessionsUrl: new URL('/v1/sessions', platformOrigin).href,
      grantsUrl: new URL('/v1/inference/grants', platformOrigin).href,
      timeoutMs: parseInteger(
        env,
        'OBARITO_PLATFORM_TIMEOUT_MS',
        DEFAULT_PLATFORM_TIMEOUT_MS,
        1000,
        30000,
      ),
    },
    knowledge: {
      origin: knowledgeOrigin,
      timeoutMs: parseInteger(
        env,
        'OBARITO_KNOWLEDGE_TIMEOUT_MS',
        DEFAULT_PLATFORM_TIMEOUT_MS,
        1000,
        30000,
      ),
      searchProjectionRetries: parseInteger(
        env,
        'OBARITO_SEARCH_PROJECTION_RETRIES',
        DEFAULT_SEARCH_PROJECTION_RETRIES,
        0,
        30,
      ),
      searchProjectionDelayMs: parseInteger(
        env,
        'OBARITO_SEARCH_PROJECTION_DELAY_MS',
        DEFAULT_SEARCH_PROJECTION_DELAY_MS,
        0,
        5000,
      ),
      discoveryTimeoutMs: parseInteger(env, 'OBARITO_DISCOVERY_TIMEOUT_MS', 2500, 250, 10000),
      contributorToken:
        typeof env.OBARITO_KNOWLEDGE_CONTRIBUTOR_TOKEN === 'string' &&
        env.OBARITO_KNOWLEDGE_CONTRIBUTOR_TOKEN.trim().length >= 32
          ? env.OBARITO_KNOWLEDGE_CONTRIBUTOR_TOKEN.trim()
          : undefined,
    },
    oidc,
    public: {
      name: 'OBARITO',
      /** Lifecycle capability is server-owned; browser STT remains disabled. */
      voiceEnabled: false,
      voiceLifecycleEnabled: voice != null,
      links,
      auth: {
        guest: true,
        password: true,
        passkey: true,
        oidc: oidc.enabled ? { label: oidc.label, provider: oidc.provider } : null,
      },
    },
  };
};

const restrictInterface = (value = {}, config) => ({
  ...value,
  logo: { ...value?.logo, url: '/obarito/logo.svg' },
  customWelcome: config.public.name,
  landingHeading: 'greeting',
  landingFooter: false,
  memories: false,
  temporaryChat: false,
  bookmarks: false,
  modelSelect: false,
  parameters: false,
  presets: false,
  playground: true,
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
    bridge.baseURL !== new URL('/api/obarito/v1', config.internalOrigin).href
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
      socialLoginEnabled: false,
      openidAutoRedirect: false,
      openidLoginEnabled: false,
      passkeyLoginEnabled: true,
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
  voiceConfig,
};
