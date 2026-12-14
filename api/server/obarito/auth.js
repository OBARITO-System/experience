const { tenantContextMiddleware } = require('@librechat/api');

const enabled = () =>
  ['1', 'true'].includes(process.env.OBARITO_EXPERIENCE_ENABLED?.trim().toLowerCase() ?? '');

const requirePlatform = (req, res, next) => {
  if (!enabled()) return false;
  if (!req.user || req.authStrategy !== 'platform' || !req.obaritoActor) {
    res.status(401).json({ code: 'PLATFORM_SESSION_REQUIRED' });
    return true;
  }
  tenantContextMiddleware(req, res, (error) => {
    if (error) return next(error);
    next();
  });
  return true;
};

const optionalPlatform = (req, res, next) => {
  if (!enabled()) return false;
  if (!req.user || req.authStrategy !== 'platform') {
    next();
    return true;
  }
  tenantContextMiddleware(req, res, (error) => {
    if (error) return next(error);
    next();
  });
  return true;
};

module.exports = {
  optionalPlatform,
  requirePlatform,
};
