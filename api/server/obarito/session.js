const crypto = require('crypto');
const cookies = require('cookie');
const { rateLimit } = require('express-rate-limit');
const { tenantContextMiddleware } = require('@librechat/api');
const { SystemRoles } = require('librechat-data-provider');
const { createUserIfAbsent, findUser } = require('~/models');

const COOKIE = 'obarito_session';
const IDENTITY_HEADERS = ['x-identity-id', 'x-account-id', 'x-tenant-id', 'x-user-id'];
const GUEST_DEVICE = { name: 'OBARITO Web', platform: 'web' };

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
  const kind = ['guest', 'password', 'oidc', 'passkey'].includes(value.kind)
    ? value.kind
    : 'passkey';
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
    kind,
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
  const identity = {
    provider: 'platform',
    idOnTheSource: actor.identityId,
    tenantId: actor.tenantId,
  };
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

const sessionCookies = (upstream) => {
  const values =
    typeof upstream.headers?.getSetCookie === 'function'
      ? upstream.headers.getSetCookie()
      : [upstream.headers?.get?.('set-cookie')].filter(Boolean);
  return values.flatMap((value) => {
    if (typeof value !== 'string') return [];
    const [pair, ...attributes] = value.split(';');
    const [name] = pair.split('=');
    if (name.trim() !== COOKIE) return [];
    const token = pair.slice(pair.indexOf('=') + 1).trim();
    if (!/^[A-Za-z0-9._~-]{1,4096}$/.test(token)) return [];
    return [[pair, ...attributes.filter((attribute) => !/^\s*domain=/i.test(attribute))].join(';')];
  });
};

const forwardSessionCookies = (upstream, res) => {
  if (typeof res.append !== 'function') return;
  for (const value of sessionCookies(upstream)) {
    res.append('Set-Cookie', value);
  }
};

const guestSession = (upstream) => {
  for (const value of sessionCookies(upstream)) {
    const pair = value.split(';', 1)[0];
    const index = pair.indexOf('=');
    return pair.slice(index + 1).trim();
  }
};

const bindSession = (req, session) => {
  const values = typeof req.headers.cookie === 'string' ? req.headers.cookie.split(';') : [];
  const cookies = values
    .map((value) => value.trim())
    .filter((value) => value && value.slice(0, value.indexOf('=')) !== COOKIE);
  req.headers.cookie = [...cookies, `${COOKIE}=${session}`].join('; ');
};

const guestLocale = (value) => {
  const candidate = typeof value === 'string' ? value.split(',')[0]?.split(';')[0]?.trim() : '';
  return candidate &&
    /^[A-Za-z]{2,3}(?:-[A-Za-z0-9]{2,8})*$/.test(candidate) &&
    candidate.length <= 35
    ? candidate
    : undefined;
};

const attachGuestSession = async ({ req, res, config, fetcher }) => {
  let upstream;
  try {
    const locale = guestLocale(req.get?.('accept-language') ?? req.headers['accept-language']);
    upstream = await fetcher(config.platform.guestUrl, {
      method: 'POST',
      headers: { accept: 'application/json', 'content-type': 'application/json' },
      body: JSON.stringify({ ...(locale ? { locale } : {}), device: GUEST_DEVICE }),
      redirect: 'error',
      signal: AbortSignal.timeout(config.platform.timeoutMs),
    });
  } catch {
    return { status: 503, code: 'PLATFORM_UNAVAILABLE' };
  }
  if (!upstream.ok) return { status: 503, code: 'PLATFORM_UNAVAILABLE' };
  const session = guestSession(upstream);
  if (!session) return { status: 502, code: 'PLATFORM_GUEST_SESSION_INVALID' };
  const resolved = await resolveActor({ session, config, fetcher });
  if (!resolved.actor) return resolved;
  const attached = await attachActor(req, res, { actor: resolved.actor, session, config });
  if (!attached) return { status: 503, code: 'EXPERIENCE_IDENTITY_UNAVAILABLE' };
  bindSession(req, session);
  forwardSessionCookies(upstream, res);
  for (const value of resolved.cookies ?? []) {
    if (typeof res.append === 'function') res.append('Set-Cookie', value);
  }
  return { actor: resolved.actor };
};

const guestEntry = (req) =>
  (req.method === 'GET' && req.path === '/obarito/v1/status') ||
  (req.method === 'POST' &&
    ['/obarito/v1/chat/completions', '/agents/chat/OBARITO'].includes(req.path));

const resolveActor = async ({ session, config, fetcher }) => {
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
    return { status: 503, code: 'PLATFORM_UNAVAILABLE' };
  } finally {
    clearTimeout(timeout);
  }

  if (upstream.status === 401 || upstream.status === 403) {
    return { status: 401, code: 'PLATFORM_SESSION_REQUIRED', stale: true };
  }
  if (!upstream.ok) {
    return { status: 503, code: 'PLATFORM_UNAVAILABLE' };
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
    return { status: 401, code: 'PLATFORM_SESSION_REVOKED', stale: true };
  }
  if (!actor) {
    return { status: 502, code: 'PLATFORM_IDENTITY_INVALID' };
  }
  return { actor, cookies: sessionCookies(upstream) };
};

const attachActor = (req, res, { actor, session, config }) =>
  new Promise((resolve, reject) => {
    req.obaritoActor = actor;
    req.user = { id: actor.identityId, tenantId: actor.tenantId };
    tenantContextMiddleware(req, res, (contextError) => {
      if (contextError) return reject(contextError);
      void resolveUser(actor, config.platform.origin)
        .then((user) => {
          if (!user) return resolve(false);
          user.id = user._id.toString();
          user.email = '';
          user.openidId = actor.identityId;
          user.name = actor.displayName;
          user.obaritoKind = actor.kind;
          user.federatedTokens = {
            access_token: session,
            expires_at: Math.floor(Date.now() / 1000) + 60,
          };
          req.user = user;
          req.authStrategy = 'platform';
          resolve(true);
        })
        .catch(reject);
    });
  });

const createSessionMiddleware = ({ config, fetcher = fetch } = {}) => {
  if (!config) throw new Error('OBARITO session adapter requires config');
  const guestLimiter = rateLimit({
    windowMs: 60 * 60 * 1000,
    limit: 30,
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    handler: (_req, res) => respond(res, 429, 'TOO_MANY_ATTEMPTS'),
  });

  return async (req, res, next) => {
    stripIdentityHeaders(req.headers);
    const session = sessionValue(req);
    if (!session) {
      if (!guestEntry(req)) return next();
      return guestLimiter(req, res, async () => {
        try {
          const guest = await attachGuestSession({ req, res, config, fetcher });
          if (!guest.actor) return respond(res, guest.status, guest.code);
          return next();
        } catch (error) {
          return next(error);
        }
      });
    }

    const resolved = await resolveActor({ session, config, fetcher });
    if (resolved.stale) {
      // An expired or revoked session continues unauthenticated so sign-in and guest access work.
      res.clearCookie(COOKIE, { path: '/' });
      if (guestEntry(req)) {
        return guestLimiter(req, res, async () => {
          try {
            const guest = await attachGuestSession({ req, res, config, fetcher });
            if (!guest.actor) return respond(res, guest.status, guest.code);
            return next();
          } catch (error) {
            return next(error);
          }
        });
      }
      req.obaritoStaleSession = true;
      return next();
    }
    if (!resolved.actor) {
      return respond(res, resolved.status, resolved.code);
    }
    try {
      const attached = await attachActor(req, res, {
        actor: resolved.actor,
        session,
        config,
      });
      if (!attached) return respond(res, 503, 'EXPERIENCE_IDENTITY_UNAVAILABLE');
      for (const value of resolved.cookies ?? []) {
        if (typeof res.append === 'function') res.append('Set-Cookie', value);
      }
      return next();
    } catch (error) {
      return next(error);
    }
  };
};

module.exports = {
  COOKIE,
  attachGuestSession,
  attachActor,
  createSessionMiddleware,
  forwardSessionCookies,
  guestEntry,
  parseActor,
  resolveActor,
  sessionCookies,
  sessionValue,
  stripIdentityHeaders,
};
