const express = require('express');
const cookies = require('cookie');
const { rateLimit } = require('express-rate-limit');
const { copyCookie, safeCookie } = require('./platform');

const FLOW_COOKIE = 'obarito_oidc';
const FLOW_PATH = '/oauth/openid';
const FLOW_MAX_AGE_MS = 10 * 60 * 1000;

const defaultClient = () => require('openid-client');
const defaultConfiguration = () => require('~/strategies').getOpenIdConfig();

const readFlow = (req) => {
  const raw = req.headers.cookie ? cookies.parse(req.headers.cookie)[FLOW_COOKIE] : undefined;
  if (typeof raw !== 'string' || raw.length > 2048) return;
  try {
    const flow = JSON.parse(Buffer.from(raw, 'base64url').toString('utf8'));
    const valid = ['verifier', 'state', 'nonce'].every(
      (key) => typeof flow?.[key] === 'string' && /^[A-Za-z0-9_-]{16,256}$/.test(flow[key]),
    );
    return valid ? flow : undefined;
  } catch {
    return;
  }
};

/**
 * Sign-in with the deployment's configured OpenID provider (Google on obarito.tech). The provider
 * ID token is exchanged for a canonical Platform session; Experience never mints its own identity.
 */
const createOidcRouter = ({
  config,
  fetcher = fetch,
  getClient = defaultClient,
  getConfiguration = defaultConfiguration,
} = {}) => {
  if (!config) throw new Error('OBARITO OIDC adapter requires config');
  const router = express.Router();
  const secure = config.origin.startsWith('https:');
  const failed = (res) => res.redirect(302, '/login?error=auth_failed');
  const configuration = () => {
    if (!config.oidc?.enabled) return;
    try {
      return getConfiguration() ?? undefined;
    } catch {
      return;
    }
  };

  router.use(
    rateLimit({
      windowMs: 15 * 60 * 1000,
      limit: 40,
      standardHeaders: 'draft-7',
      legacyHeaders: false,
      handler: (_req, res) => res.redirect(302, '/login?error=auth_rate_limited'),
    }),
  );

  router.get('/openid', async (_req, res) => {
    const discovered = configuration();
    if (!discovered) return res.status(404).json({ code: 'EXPERIENCE_SIGN_IN_UNAVAILABLE' });
    const client = getClient();
    const flow = {
      verifier: client.randomPKCECodeVerifier(),
      state: client.randomState(),
      nonce: client.randomNonce(),
    };
    let url;
    try {
      url = client.buildAuthorizationUrl(discovered, {
        redirect_uri: config.oidc.redirectUri,
        scope: config.oidc.scope,
        code_challenge: await client.calculatePKCECodeChallenge(flow.verifier),
        code_challenge_method: 'S256',
        state: flow.state,
        nonce: flow.nonce,
        prompt: 'select_account',
      });
    } catch {
      return failed(res);
    }
    res.cookie(FLOW_COOKIE, Buffer.from(JSON.stringify(flow)).toString('base64url'), {
      httpOnly: true,
      secure,
      sameSite: 'lax',
      path: FLOW_PATH,
      maxAge: FLOW_MAX_AGE_MS,
    });
    return res.redirect(302, url.href);
  });

  router.get('/openid/callback', async (req, res) => {
    const flow = readFlow(req);
    res.clearCookie(FLOW_COOKIE, { httpOnly: true, secure, sameSite: 'lax', path: FLOW_PATH });
    const discovered = configuration();
    if (!flow || !discovered) return failed(res);

    let idToken;
    try {
      const tokens = await getClient().authorizationCodeGrant(
        discovered,
        new URL(req.originalUrl, config.origin),
        {
          pkceCodeVerifier: flow.verifier,
          expectedState: flow.state,
          expectedNonce: flow.nonce,
          idTokenExpected: true,
        },
      );
      idToken = tokens?.id_token;
    } catch {
      return failed(res);
    }
    if (typeof idToken !== 'string' || idToken.length > 8192) return failed(res);

    const cookie = req.obaritoActor?.kind === 'guest' ? safeCookie(req) : undefined;
    let upstream;
    try {
      upstream = await fetcher(config.platform.oidcExchangeUrl, {
        method: 'POST',
        headers: {
          accept: 'application/json',
          'content-type': 'application/json',
          ...(cookie ? { cookie } : {}),
        },
        body: JSON.stringify({ idToken, device: { name: 'OBARITO Web', platform: 'web' } }),
        redirect: 'error',
        signal: AbortSignal.timeout(config.platform.timeoutMs),
      });
    } catch {
      return failed(res);
    }
    if (!upstream.ok) return failed(res);
    copyCookie(upstream, res);
    return res.redirect(302, '/c/new');
  });

  return router;
};

module.exports = {
  createOidcRouter,
  readFlow,
};
