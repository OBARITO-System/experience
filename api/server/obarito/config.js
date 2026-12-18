const DEFAULT_MAX_CONTEXT_CHARS = 40000;
const DEFAULT_INFERENCE_TIMEOUT_MS = 300000;
const DEFAULT_MAX_OUTPUT_TOKENS = 4096;
const DEFAULT_MAX_INPUT_TOKENS = 16000;
const DEFAULT_MAX_COST_MINOR_UNITS = 0;
const DEFAULT_MAX_STREAM_BYTES = 2 * 1024 * 1024;
const DEFAULT_PLATFORM_TIMEOUT_MS = 5000;
const DEFAULT_SEARCH_PROJECTION_RETRIES = 8;
const DEFAULT_SEARCH_PROJECTION_DELAY_MS = 500;
const path = require('node:path');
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

const composeHost = (hostname) =>
  hostname !== 'localhost' &&
  hostname !== '127.0.0.1' &&
  hostname !== '[::1]' &&
  (/^[a-z][a-z0-9_-]*$/i.test(hostname) ||
    /^(10(?:\.\d{1,3}){3}|172\.(1[6-9]|2\d|3[01])(?:\.\d{1,3}){2}|192\.168(?:\.\d{1,3}){2})$/.test(
      hostname,
    ));

const parseOrigin = (env, key, allowComposeHttp = false) => {
  const value = required(env, key);
  let url;
  try {
    url = new URL(value);
  } catch {
    throw new Error(`Invalid OBARITO experience config: ${key} must be a URL`);
  }
  const local = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
  if (
    (url.protocol !== 'https:' &&
      !(url.protocol === 'http:' && (local || (allowComposeHttp && composeHost(url.hostname))))) ||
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
  const gatewayOrigin = parseOrigin(env, 'OBARITO_GATEWAY_ORIGIN', true);
  const platformOrigin = parseOrigin(env, 'OBARITO_PLATFORM_ORIGIN', true);
  const knowledgeOrigin = parseOrigin(env, 'OBARITO_KNOWLEDGE_ORIGIN', true);
  const experienceOrigin = parseOrigin(env, 'DOMAIN_SERVER');
  const modelId = parseModel(env);
  const modelDigest = required(env, 'OBARITO_MODEL_DIGEST');
  if (!/^sha256:[a-f0-9]{64}$/.test(modelDigest)) {
    throw new Error('Invalid OBARITO experience config: OBARITO_MODEL_DIGEST is invalid');
  }
  const links = Object.fromEntries(
    Object.entries(PLATFORM_PATHS).map(([key, path]) => [key, new URL(path, platformOrigin).href]),
  );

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
    origin: experienceOrigin,
    platform: {
      origin: platformOrigin,
      meUrl: new URL('/v1/me', platformOrigin).href,
      passkeyOptionsUrl: new URL('/v1/auth/passkeys/authenticate/options', platformOrigin).href,
      passkeyVerifyUrl: new URL('/v1/auth/passkeys/authenticate/verify', platformOrigin).href,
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
    },
    submissionsDir: path.resolve(env.OBARITO_SUBMISSIONS_DIR || 'api/data/obarito-submissions'),
    public: {
      name: 'OBARITO',
      voiceEnabled: isTrue(env.OBARITO_VOICE_ENABLED),
      wakeWordUrl: env.OBARITO_VOICE_WAKE_MODEL_URL?.trim() || '/obarito/obarito.onnx',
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
  playground: true,
  multiConvo: true,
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
