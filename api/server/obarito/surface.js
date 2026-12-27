const { obaritoChatRoute } = require('@librechat/api');
const { Constants } = require('librechat-data-provider');
const {
  GENERATION_PROTOCOL_V2,
  getRequestedGenerationProtocol,
} = require('~/server/controllers/agents/protocol');

const BLOCKED_PREFIXES = [
  '/admin',
  '/code-environments',
  '/insights',
  '/pull-requests',
  '/api-keys',
  '/keys',
  '/models',
  '/endpoints',
  '/agents',
  '/actions',
  '/mcp',
  '/presets',
  '/projects',
  '/prompts',
  '/skills',
  '/schedules',
  '/channels',
  '/memories',
];

const BLOCKED_AUTH = [
  '/auth/login',
  '/auth/register',
  '/auth/requestPasswordReset',
  '/auth/resetPassword',
  '/auth/2fa',
  '/auth/cloudfront/refresh',
  '/auth/graph-token',
  '/auth/sharepoint-download',
];

const blocked = (path, method = 'GET') =>
  BLOCKED_PREFIXES.some((prefix) => path === prefix || path.startsWith(`${prefix}/`)) ||
  BLOCKED_AUTH.some((prefix) => path === prefix || path.startsWith(`${prefix}/`)) ||
  (path.startsWith('/auth/passkey') &&
    path !== '/auth/passkey/login/options' &&
    path !== '/auth/passkey/login/verify') ||
  (path.startsWith('/user/') && path !== '/user') ||
  (path === '/user' && method !== 'GET');

const generationOverride = (value) =>
  typeof value === 'string' && value.length > 0 && !value.includes(Constants.COMMON_DIVIDER)
    ? `${value}${Constants.COMMON_DIVIDER}0`
    : value;

const denyAlternateSurfaces = (req, res, next) => {
  if (req.authStrategy === 'platform' && req.obaritoActor) {
    const route = obaritoChatRoute(req.method, req.path, req.body, process.env.OBARITO_MODEL_ID);
    if (route === 'submit') {
      req.body.endpointType = 'custom';
      req.body.spec = 'obarito';
      if (getRequestedGenerationProtocol(req) === GENERATION_PROTOCOL_V2) {
        for (const key of ['overrideUserMessageId', 'overrideConvoId']) {
          if (typeof req.body[key] === 'string') {
            req.body[key] = generationOverride(req.body[key]);
          }
        }
      }
    }
    if (route) return next();
  }
  if (!blocked(req.path, req.method)) return next();
  return res.status(404).json({ code: 'EXPERIENCE_SURFACE_UNAVAILABLE' });
};

const denyDirectOAuth = (_req, res) =>
  res.status(404).json({ code: 'EXPERIENCE_CANONICAL_SIGN_IN_REQUIRED' });

module.exports = {
  denyDirectOAuth,
  denyAlternateSurfaces,
  blocked,
};
