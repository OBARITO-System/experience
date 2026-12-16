const express = require('express');
const cookies = require('cookie');
const { rateLimit } = require('express-rate-limit');
const { requireJwtAuth } = require('~/server/middleware');
const requireSameOrigin = require('~/server/middleware/requireSameOrigin');
const { COOKIE, attachActor, resolveActor } = require('./session');
const { economySummary } = require('./operations');

const WEB_DEVICE = { name: 'OBARITO Web', platform: 'web' };
const limiter = (limit, windowMs) =>
  rateLimit({
    windowMs,
    limit,
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    handler: (_req, res) => res.status(429).json({ code: 'TOO_MANY_ATTEMPTS' }),
  });

const cookieToken = (upstream) => {
  const values =
    typeof upstream.headers?.getSetCookie === 'function'
      ? upstream.headers.getSetCookie()
      : [upstream.headers?.get?.('set-cookie')].filter(Boolean);
  for (const value of values) {
    if (typeof value !== 'string') continue;
    const [pair] = value.split(';');
    const index = pair.indexOf('=');
    if (index > 0 && pair.slice(0, index).trim() === COOKIE) {
      const token = pair.slice(index + 1).trim();
      if (/^[A-Za-z0-9._~-]{16,4096}$/.test(token)) return token;
    }
  }
};

const locale = (value) => {
  const candidate = typeof value === 'string' ? value.split(',')[0]?.split(';')[0]?.trim() : '';
  return candidate &&
    /^[A-Za-z]{2,3}(?:-[A-Za-z0-9]{2,8})*$/.test(candidate) &&
    candidate.length <= 35
    ? candidate
    : undefined;
};

const userPayload = (user, actor) => ({
  id: user.id,
  name: user.name,
  username: user.username,
  email: '',
  provider: 'platform',
  role: user.role,
  obaritoKind: actor?.kind ?? user.obaritoKind,
});

const JSON_TYPE = 'application/json';

const safeCookie = (req) => {
  const value = req.headers.cookie ? cookies.parse(req.headers.cookie)[COOKIE] : undefined;
  return typeof value === 'string' && value ? `${COOKIE}=${value}` : undefined;
};

const copyCookie = (upstream, res) => {
  const values =
    typeof upstream.headers?.getSetCookie === 'function'
      ? upstream.headers.getSetCookie()
      : [upstream.headers?.get?.('set-cookie')].filter(Boolean);
  for (const value of values) {
    if (typeof value !== 'string') continue;
    const [pair, ...attributes] = value.split(';');
    const [name] = pair.split('=');
    if (name.trim() !== COOKIE) continue;
    const safe = [pair, ...attributes.filter((attribute) => !/^\s*domain=/i.test(attribute))].join(
      ';',
    );
    res.append('Set-Cookie', safe);
  }
};

const problem = (res, status, code) => res.status(status).json({ code });

const proxyHeaders = (req, cookie) => {
  const headers = { accept: JSON_TYPE, cookie };
  if (req.headers['idempotency-key']) headers['idempotency-key'] = req.headers['idempotency-key'];
  if (req.headers['if-match']) headers['if-match'] = req.headers['if-match'];
  if (req.method !== 'GET') headers['content-type'] = JSON_TYPE;
  return headers;
};

const proxyResult = async (res, upstream) => {
  if (upstream.status === 204) return res.status(204).end();
  let body;
  try {
    body = await upstream.json();
  } catch {
    return problem(res, upstream.ok ? 502 : 503, 'INVALID_PLATFORM_RESPONSE');
  }
  if (!upstream.ok) {
    const code =
      typeof body?.code === 'string' && /^[A-Z0-9_]{1,80}$/.test(body.code)
        ? body.code
        : 'PLATFORM_REQUEST_REJECTED';
    return res.status(upstream.status).json({ code });
  }
  if (
    body &&
    typeof body.downloadUrl === 'string' &&
    /^\/v1\/workspace\/outputs\/[A-Za-z0-9._:-]{1,128}$/.test(body.downloadUrl)
  ) {
    body.downloadUrl = `/api${body.downloadUrl.replace('/v1', '/platform')}`;
  }
  const etag = upstream.headers?.get?.('etag');
  if (etag) res.setHeader('etag', etag);
  return res.status(upstream.status).json(body);
};

const createPlatformRouter = ({ config, fetcher = fetch } = {}) => {
  if (!config) throw new Error('OBARITO Platform adapter requires config');
  const router = express.Router();

  // Expose only the selected bridge, without provider URLs, keys or other catalogs.
  router.get('/endpoints', requireJwtAuth, (_req, res) =>
    res.json({
      OBARITO: {
        type: 'custom',
        userProvide: false,
        userProvideURL: false,
        modelDisplayLabel: 'OBARITO',
      },
    }),
  );
  router.get('/models', requireJwtAuth, (_req, res) =>
    res.json({ OBARITO: [config.gateway.modelId] }),
  );

  router.post(
    ['/auth/passkey/login/options', '/auth/passkeys/login/options'],
    requireSameOrigin,
    async (_req, res) => {
      let upstream;
      try {
        upstream = await fetcher(config.platform.passkeyOptionsUrl, {
          method: 'POST',
          headers: { accept: JSON_TYPE, 'content-type': JSON_TYPE },
          body: '{}',
          redirect: 'error',
        });
      } catch {
        return problem(res, 503, 'PLATFORM_UNAVAILABLE');
      }
      if (!upstream.ok) {
        return problem(res, upstream.status === 429 ? 429 : 503, 'PLATFORM_AUTH_UNAVAILABLE');
      }
      let body;
      try {
        body = await upstream.json();
      } catch {
        return problem(res, 502, 'PLATFORM_AUTH_INVALID');
      }
      if (!body || !body.challengeId || !body.options) {
        return problem(res, 502, 'PLATFORM_AUTH_INVALID');
      }
      copyCookie(upstream, res);
      return res.status(200).json({ options: body.options, sessionId: body.challengeId });
    },
  );

  router.post(
    ['/auth/passkey/login/verify', '/auth/passkeys/login/verify'],
    requireSameOrigin,
    async (req, res) => {
      const challengeId = typeof req.body?.sessionId === 'string' ? req.body.sessionId : undefined;
      const response = req.body?.credential;
      if (!challengeId || !response) {
        return problem(res, 400, 'INVALID_PLATFORM_AUTH_REQUEST');
      }

      let upstream;
      try {
        upstream = await fetcher(config.platform.passkeyVerifyUrl, {
          method: 'POST',
          headers: { accept: JSON_TYPE, 'content-type': JSON_TYPE },
          body: JSON.stringify({
            challengeId,
            response,
            device: { name: 'OBARITO Web', platform: 'web' },
          }),
          redirect: 'error',
        });
      } catch {
        return problem(res, 503, 'PLATFORM_UNAVAILABLE');
      }
      if (!upstream.ok) {
        return problem(res, upstream.status === 401 ? 401 : 503, 'PLATFORM_AUTH_REJECTED');
      }
      copyCookie(upstream, res);
      return res.status(200).json({});
    },
  );

  router.post('/auth/logout', requireSameOrigin, async (req, res) => {
    const cookie = safeCookie(req);
    if (!cookie) return problem(res, 401, 'PLATFORM_SESSION_REQUIRED');
    let upstream;
    try {
      upstream = await fetcher(config.platform.sessionsUrl, {
        method: 'DELETE',
        headers: { accept: JSON_TYPE, cookie },
        redirect: 'error',
      });
    } catch {
      return problem(res, 503, 'PLATFORM_UNAVAILABLE');
    }
    if (!upstream.ok) {
      return problem(res, 502, 'PLATFORM_LOGOUT_REJECTED');
    }
    res.clearCookie(COOKIE, { path: '/' });
    return res.status(204).end();
  });

  const guestLimiter = limiter(30, 60 * 60 * 1000);
  const credentialLimiter = limiter(20, 15 * 60 * 1000);

  const createGuest = async (req, res) => {
    let upstream;
    try {
      const language = locale(req.get('accept-language'));
      upstream = await fetcher(config.platform.guestUrl, {
        method: 'POST',
        headers: { accept: JSON_TYPE, 'content-type': JSON_TYPE },
        body: JSON.stringify({ ...(language ? { locale: language } : {}), device: WEB_DEVICE }),
        redirect: 'error',
        signal: AbortSignal.timeout(config.platform.timeoutMs),
      });
    } catch {
      return;
    }
    const session = upstream.ok ? cookieToken(upstream) : undefined;
    if (!session) return;
    const resolved = await resolveActor({ session, config, fetcher });
    if (!resolved.actor) return;
    if (!(await attachActor(req, res, { actor: resolved.actor, session, config }))) return;
    copyCookie(upstream, res);
    return resolved.actor;
  };

  router.post('/auth/refresh', async (req, res, next) => {
    if (req.user && req.authStrategy === 'platform' && req.obaritoActor) {
      return res
        .status(200)
        .json({ token: 'platform-session', user: userPayload(req.user, req.obaritoActor) });
    }
    if (safeCookie(req) && !req.obaritoStaleSession) {
      return problem(res, 401, 'PLATFORM_SESSION_REQUIRED');
    }
    return guestLimiter(req, res, async () => {
      try {
        const actor = await createGuest(req, res);
        if (!actor) return problem(res, 401, 'PLATFORM_SESSION_REQUIRED');
        return res
          .status(200)
          .json({ token: 'platform-session', user: userPayload(req.user, actor) });
      } catch (error) {
        return next(error);
      }
    });
  });

  const credentialRoute = (route, url, read) =>
    router.post(route, requireSameOrigin, credentialLimiter, async (req, res) => {
      const body = read(req.body ?? {});
      if (!body) return problem(res, 400, 'INVALID_CREDENTIALS_REQUEST');
      const cookie = req.obaritoActor?.kind === 'guest' ? safeCookie(req) : undefined;
      let upstream;
      try {
        upstream = await fetcher(url, {
          method: 'POST',
          headers: {
            accept: JSON_TYPE,
            'content-type': JSON_TYPE,
            ...(cookie ? { cookie } : {}),
          },
          body: JSON.stringify({ ...body, device: WEB_DEVICE }),
          redirect: 'error',
          signal: AbortSignal.timeout(config.platform.timeoutMs),
        });
      } catch {
        return problem(res, 503, 'PLATFORM_UNAVAILABLE');
      }
      if (!upstream.ok) {
        const status = [400, 401, 409, 429].includes(upstream.status) ? upstream.status : 503;
        const codes = {
          400: 'INVALID_CREDENTIALS_REQUEST',
          401: 'INVALID_CREDENTIALS',
          409: 'EMAIL_TAKEN',
          429: 'TOO_MANY_ATTEMPTS',
        };
        return problem(res, status, codes[status] ?? 'PLATFORM_AUTH_UNAVAILABLE');
      }
      copyCookie(upstream, res);
      return res.status(200).json({});
    });

  const field = (value, min, max) =>
    typeof value === 'string' && value.length >= min && value.length <= max ? value : undefined;

  credentialRoute('/auth/password/login', config.platform.passwordLoginUrl, (body) => {
    const email = field(body.email, 3, 254);
    const password = field(body.password, 1, 200);
    return email && password ? { email: email.trim(), password } : undefined;
  });

  credentialRoute('/auth/password/register', config.platform.passwordRegisterUrl, (body) => {
    const email = field(body.email, 3, 254);
    const password = field(body.password, 10, 200);
    const displayName = body.displayName ? field(body.displayName.trim?.(), 1, 200) : undefined;
    if (!email || !password || (body.displayName && !displayName)) return;
    return { email: email.trim(), password, ...(displayName ? { displayName } : {}) };
  });

  const proxy = (method, route, upstreamPath = route.replace('/platform', '')) => {
    const guards = method === 'get' ? [requireJwtAuth] : [requireJwtAuth, requireSameOrigin];
    router[method](route, ...guards, async (req, res) => {
      const cookie = safeCookie(req);
      if (!cookie) return problem(res, 401, 'PLATFORM_SESSION_REQUIRED');
      const destination = new URL(
        `/v1${upstreamPath.replace(/:([a-zA-Z]+)/g, (_match, key) =>
          encodeURIComponent(req.params[key]),
        )}`,
        config.platform.origin,
      );
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), config.platform.timeoutMs);
      let upstream;
      try {
        upstream = await fetcher(destination.href, {
          method: method.toUpperCase(),
          headers: proxyHeaders(req, cookie),
          ...(method !== 'get' ? { body: JSON.stringify(req.body ?? {}) } : {}),
          redirect: 'error',
          signal: controller.signal,
        });
      } catch {
        return problem(res, 503, 'PLATFORM_UNAVAILABLE');
      } finally {
        clearTimeout(timeout);
      }
      return proxyResult(res, upstream);
    });
  };

  proxy('get', '/platform/me', '/me');
  proxy('get', '/platform/preferences', '/preferences');
  proxy('patch', '/platform/preferences', '/preferences');
  proxy('get', '/platform/sessions', '/sessions');
  proxy('delete', '/platform/sessions', '/sessions');
  proxy('get', '/platform/assets', '/assets');
  proxy('post', '/platform/assets', '/assets');
  proxy('post', '/platform/assets/:id/complete', '/assets/:id/complete');
  proxy('get', '/platform/workspace/projects', '/workspace/projects');
  proxy('post', '/platform/workspace/projects', '/workspace/projects');
  proxy('get', '/platform/workspace/memory', '/workspace/memory');
  proxy('post', '/platform/workspace/memory', '/workspace/memory');
  proxy('delete', '/platform/workspace/memory', '/workspace/memory');
  proxy('post', '/platform/workspace/outputs', '/workspace/outputs');
  router.get('/platform/workspace/outputs/:id', requireJwtAuth, async (req, res) => {
    const outputId = req.params.id;
    if (!/^[A-Za-z0-9._:-]{1,128}$/.test(outputId)) {
      return problem(res, 400, 'INVALID_WORKSPACE_OUTPUT');
    }
    const cookie = safeCookie(req);
    if (!cookie) return problem(res, 401, 'PLATFORM_SESSION_REQUIRED');
    let upstream;
    try {
      upstream = await fetcher(
        new URL(`/v1/workspace/outputs/${encodeURIComponent(outputId)}`, config.platform.origin)
          .href,
        {
          headers: { accept: '*/*', cookie },
          redirect: 'error',
          signal: AbortSignal.timeout(config.platform.timeoutMs),
        },
      );
    } catch {
      return problem(res, 503, 'PLATFORM_UNAVAILABLE');
    }
    if (!upstream.ok) {
      return problem(res, upstream.status === 404 ? 404 : 502, 'WORKSPACE_OUTPUT_UNAVAILABLE');
    }
    const bytes = new Uint8Array(await upstream.arrayBuffer());
    if (bytes.byteLength > 2_000_000) {
      return problem(res, 502, 'INVALID_WORKSPACE_OUTPUT');
    }
    res.setHeader(
      'content-type',
      upstream.headers?.get?.('content-type') || 'application/octet-stream',
    );
    const disposition = upstream.headers?.get?.('content-disposition');
    if (disposition && /^attachment;/i.test(disposition)) {
      res.setHeader('content-disposition', disposition);
    }
    return res.status(200).send(Buffer.from(bytes));
  });
  proxy('get', '/platform/contributor/utilization', '/contributor/utilization');
  proxy('get', '/platform/contributor/ledger', '/contributor/ledger');
  proxy('get', '/platform/contributor/payouts', '/contributor/payouts');
  router.get('/platform/economy', requireJwtAuth, async (req, res) => {
    const session = req.headers.cookie ? cookies.parse(req.headers.cookie)[COOKIE] : undefined;
    if (!session) return problem(res, 401, 'PLATFORM_SESSION_REQUIRED');
    try {
      return res.status(200).json(await economySummary({ config, fetcher, session }));
    } catch {
      return problem(res, 503, 'PLATFORM_UNAVAILABLE');
    }
  });
  proxy('get', '/platform/capabilities', '/capabilities');
  proxy('post', '/platform/search', '/search');
  proxy('post', '/platform/tasks', '/tasks');
  proxy('get', '/platform/tasks/:id', '/tasks/:id');
  proxy('post', '/platform/tasks/:id/approvals', '/tasks/:id/approvals');
  proxy('post', '/platform/tasks/:id/cancel', '/tasks/:id/cancel');

  return router;
};

module.exports = {
  copyCookie,
  createPlatformRouter,
  safeCookie,
};
