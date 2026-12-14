const jwt = require('jsonwebtoken');

const audienceMatches = (audience, expected) =>
  audience === expected || (Array.isArray(audience) && audience.includes(expected));

const identityText = (value) =>
  typeof value === 'string' && value.trim().length > 0 && value.length <= 512
    ? value.trim()
    : undefined;

const unixTime = (value) => Number.isSafeInteger(value) && value > 0;
const audienceValue = (value) =>
  identityText(value) != null ||
  (Array.isArray(value) && value.length > 0 && value.every(identityText));

const decodeContext = (token) => {
  const payload = jwt.decode(token);
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    throw new Error('invalid delegated identity');
  }

  const scopes = payload.scopes;
  if (
    !identityText(payload.sub) ||
    !identityText(payload.tenantId) ||
    !identityText(payload.sessionId) ||
    !identityText(payload.iss) ||
    !identityText(payload.jti) ||
    !audienceValue(payload.aud) ||
    !unixTime(payload.authTime) ||
    !unixTime(payload.iat) ||
    !unixTime(payload.exp) ||
    !Array.isArray(scopes) ||
    scopes.length === 0 ||
    scopes.some((scope) => !identityText(scope)) ||
    (payload.deviceId != null && !identityText(payload.deviceId))
  ) {
    throw new Error('invalid delegated identity');
  }

  return {
    sub: payload.sub,
    tenantId: payload.tenantId,
    sessionId: payload.sessionId,
    ...(payload.deviceId ? { deviceId: payload.deviceId } : {}),
    scopes: [...new Set(scopes)],
    authTime: payload.authTime,
    iss: payload.iss,
    aud: payload.aud,
    iat: payload.iat,
    exp: payload.exp,
    jti: payload.jti,
  };
};

const bearer = (req) => {
  const value = req.get('authorization');
  return /^Bearer\s+/i.test(value ?? '') ? value.replace(/^Bearer\s+/i, '').trim() : '';
};

const requireIdentity = (config) => (req, res, next) => {
  if (req.authStrategy !== 'openidJwt') {
    return res.status(401).json({ code: 'CANONICAL_IDENTITY_REQUIRED' });
  }

  try {
    const context = decodeContext(bearer(req));
    if (
      context.iss.replace(/\/$/, '') !== config.identity.issuer ||
      !audienceMatches(context.aud, config.identity.audience) ||
      context.exp * 1000 <= Date.now()
    ) {
      return res.status(401).json({ code: 'CANONICAL_IDENTITY_INVALID' });
    }

    const userId = req.user?.openidId ?? req.user?.idOnTheSource;
    if (
      (userId && userId !== context.sub) ||
      (req.user?.tenantId && req.user.tenantId !== context.tenantId)
    ) {
      return res.status(403).json({ code: 'CANONICAL_IDENTITY_MISMATCH' });
    }
    if (req.get('x-tenant-id') !== context.tenantId) {
      return res.status(403).json({ code: 'CANONICAL_TENANT_MISMATCH' });
    }

    req.obaritoIdentity = context;
    return next();
  } catch {
    return res.status(401).json({ code: 'CANONICAL_IDENTITY_INVALID' });
  }
};

module.exports = {
  decodeContext,
  requireIdentity,
};
