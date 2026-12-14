const { tenantContextMiddleware } = require('@librechat/api');
const { getExperienceConfig } = require('./config');
const { requireIdentity } = require('./identity');

const enabled = () =>
  ['1', 'true'].includes(process.env.OBARITO_EXPERIENCE_ENABLED?.trim().toLowerCase() ?? '');

const strategies = (upstream) => (enabled() ? ['openidJwt'] : upstream);

const useOpenId = (upstream) => enabled() || upstream;

const matchesReuseUser = (actual, expected) =>
  enabled() ? expected == null || actual === expected : actual === expected;

const complete = (req, res, next, upstream) => {
  const config = getExperienceConfig();
  if (!config) return upstream();
  return requireIdentity(config)(req, res, () => tenantContextMiddleware(req, res, next));
};

module.exports = {
  complete,
  strategies,
  useOpenId,
  matchesReuseUser,
};
