const crypto = require('crypto');
const cookies = require('cookie');
const { tenantContextMiddleware } = require('@librechat/api');
const { SystemRoles } = require('librechat-data-provider');
const { createUserIfAbsent, findUser } = require('~/models');

const COOKIE = 'obarito_session';
const IDENTITY_HEADERS = ['x-identity-id', 'x-account-id', 'x-tenant-id', 'x-user-id'];

const text = (value, max = 512) =>
  typeof value === 'string' && value.trim().length > 0 && value.length <= max
    ? value.trim()
    : undefined;

const parseActor = (value) => {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return;
  const identityId = text(value.id);
  const tenantId = text(value.tenantId);
  const accountId = text(value.accountId);
  const displayName = text(value.displayName);
  const locale = text(value.locale, 64);
  const status = text(value.status, 64);
  const version = value.version;
  const scopes = value.scopes;
  if (
    !identityId ||
    !tenantId ||
    !accountId ||
    !displayName ||
    !locale ||
    status !== 'active' ||
    !Number.isSafeInteger(version) ||
    version < 1 ||
    !Array.isArray(scopes) ||
    !scopes.every((scope) => text(scope, 128))
  ) {
    return;
  }
  return {
    identityId,
    tenantId,
    accountId,
    displayName,
    locale,
    status,
    version,
    scopes: [...new Set(scopes)],
  };
};

const sessionValue = (req) => {
  const raw = req.headers.cookie;
  if (typeof raw === 'string') {
    const value = cookies.parse(raw)[COOKIE];
    if (value) return text(value, 4096);
  }
  const bearer = req.headers.authorization;
  return typeof bearer === 'string' && /^Bearer\s+/i.test(bearer)
    ? text(bearer.replace(/^Bearer\s+/i, ''), 4096)
    : undefined;
};

const stripIdentityHeaders = (headers) => {
  for (const name of IDENTITY_HEADERS) {
    delete headers[name];
  }
};

const projection = (actor) => {
  const hash = crypto
    .createHash('sha256')
    .update(`${actor.tenantId}\0${actor.identityId}`)
    .digest('hex');
  return {
    email: `${hash.slice(0, 32)}@experience.obarito.invalid`,
    username: `obarito-${hash.slice(0, 16)}`,
    name: actor.displayName,
  };
};

const resolveUser = async (actor, platformOrigin) => {
  const identity = { provider: 'platform', idOnTheSource: actor.identityId };
  const found = await findUser(identity);
  if (found) return found;
  const fields = projection(actor);
  const created = await createUserIfAbsent({
    ...fields,
    ...identity,
    tenantId: actor.tenantId,
    openidIssuer: platformOrigin,
    role: SystemRoles.USER,
    emailVerified: true,
  });
  if (created.ok) return created.value;
  return findUser(identity);
};

const respond = (res, status, code) => {
  res.status(status).json({ code });
};

const createSessionMiddleware = ({ config, fetcher = fetch } = {}) => {
  if (!config) throw new Error('OBARITO session adapter requires config');

  return async (req, res, next) => {
    stripIdentityHeaders(req.headers);
    const session = sessionValue(req);
    if (!session) return next();

    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), config.platform.timeoutMs);
    let upstream;
    try {
      upstream = await fetcher(config.platform.meUrl, {
        headers: {
          accept: 'application/json',
          cookie: `${COOKIE}=${session}`,
        },
        redirect: 'error',
        signal: controller.signal,
      });
    } catch {
      return respond(res, 503, 'PLATFORM_UNAVAILABLE');
    } finally {
      clearTimeout(timeout);
    }

    if (upstream.status === 401 || upstream.status === 403) {
      return respond(res, 401, 'PLATFORM_SESSION_REQUIRED');
    }
    if (!upstream.ok) {
      return respond(res, 503, 'PLATFORM_UNAVAILABLE');
    }

    let body;
    let actor;
    try {
      body = await upstream.json();
      actor = parseActor(body);
    } catch {
      actor = undefined;
    }
    if (body?.status && body.status !== 'active') {
      return respond(res, 401, 'PLATFORM_SESSION_REVOKED');
    }
    if (!actor) {
      return respond(res, 502, 'PLATFORM_IDENTITY_INVALID');
    }

    req.obaritoActor = actor;
    req.user = { id: actor.identityId, tenantId: actor.tenantId };
    return tenantContextMiddleware(req, res, (contextError) => {
      if (contextError) return next(contextError);
      void resolveUser(actor, config.platform.origin)
        .then((user) => {
          if (!user) return respond(res, 503, 'EXPERIENCE_IDENTITY_UNAVAILABLE');
          user.id = user._id.toString();
          user.email = '';
          user.openidId = actor.identityId;
          user.federatedTokens = {
            access_token: session,
            expires_at: Math.floor(Date.now() / 1000) + 60,
          };
          req.user = user;
          req.authStrategy = 'platform';
          next();
        })
        .catch(next);
    });
  };
};

module.exports = {
  COOKIE,
  createSessionMiddleware,
  parseActor,
  sessionValue,
  stripIdentityHeaders,
};
