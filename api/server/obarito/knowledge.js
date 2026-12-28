const express = require('express');
const cookies = require('cookie');
const { requireJwtAuth } = require('~/server/middleware');
const requireSameOrigin = require('~/server/middleware/requireSameOrigin');
const { requireAccount } = require('./auth');
const { knowledgeHeaders } = require('./knowledgeAuth');
const { COOKIE } = require('./session');

const JSON_TYPE = 'application/json';
const MAX_BODY_CHARS = 1024 * 1024;
const PATHS = new Set([
  '/entities/:id',
  '/entities/:id/claims',
  '/contributions/:id',
  '/sources/:id',
  '/revisions/:id',
  '/reviews/:id',
  '/publications/:id',
  '/projections/:id',
]);

const id = (value) => typeof value === 'string' && /^[A-Za-z0-9._:-]{1,128}$/.test(value);
const uuid7 = (value) =>
  typeof value === 'string' &&
  /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value);
const CODE = /^[a-z][a-z0-9_.-]{0,127}$/i;

const renderPath = (template, params) =>
  template.replace(/:([a-z]+)/g, (_match, key) => encodeURIComponent(params[key]));

const safeCookie = (req) => {
  const value = req.headers.cookie ? cookies.parse(req.headers.cookie)[COOKIE] : undefined;
  return typeof value === 'string' && value ? `${COOKIE}=${value}` : undefined;
};

const failureCode = (status) => {
  if (status === 404) return 'KNOWLEDGE_NOT_FOUND';
  if (status === 409 || status === 412) return 'KNOWLEDGE_VERSION_CONFLICT';
  if (status === 401 || status === 403) return 'KNOWLEDGE_ACCESS_DENIED';
  return 'KNOWLEDGE_REQUEST_INVALID';
};

const readResponse = async (upstream, res) => {
  let body;
  if (upstream.ok || (upstream.status >= 400 && upstream.status < 500)) {
    try {
      body = await upstream.json();
    } catch {
      return res.status(502).json({ code: 'INVALID_KNOWLEDGE_RESPONSE' });
    }
  }
  if (!upstream.ok) {
    if (upstream.status >= 400 && upstream.status < 500) {
      const code =
        typeof body?.code === 'string' && CODE.test(body.code)
          ? body.code
          : failureCode(upstream.status);
      return res.status(upstream.status === 401 ? 403 : upstream.status).json({ code });
    }
    return res.status(503).json({ code: 'KNOWLEDGE_UNAVAILABLE' });
  }
  if (JSON.stringify(body).length > MAX_BODY_CHARS) {
    return res.status(502).json({ code: 'INVALID_KNOWLEDGE_RESPONSE' });
  }
  const etag = upstream.headers.get('etag');
  if (etag) res.setHeader('etag', etag);
  return res.status(upstream.status).json(body);
};

const createKnowledgeRouter = ({ config, fetcher = fetch } = {}) => {
  if (!config) throw new Error('OBARITO Knowledge adapter requires config');
  const router = express.Router();

  router.get('/v1/public/knowledge/search', async (req, res) => {
    const url = new URL('/v1/public/knowledge/search', config.knowledge.origin);
    const query = req.url.indexOf('?');
    if (query >= 0) url.search = req.url.slice(query);
    const cookie = safeCookie(req);
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), config.knowledge.timeoutMs);
    let upstream;
    try {
      upstream = await fetcher(url.href, {
        headers: {
          accept: JSON_TYPE,
          ...(cookie ? { cookie } : {}),
        },
        redirect: 'error',
        signal: controller.signal,
      });
    } catch {
      return res.status(503).json({ code: 'KNOWLEDGE_UNAVAILABLE' });
    } finally {
      clearTimeout(timeout);
    }

    return readResponse(upstream, res);
  });

  const read = (route, target) => {
    router.get(route, requireJwtAuth, requireAccount, async (req, res) => {
      if (
        route.includes(':id') &&
        !(route.startsWith('/contributions/') ? uuid7(req.params.id) : id(req.params.id))
      ) {
        return res.status(400).json({ code: 'INVALID_KNOWLEDGE_ID' });
      }
      let auth;
      try {
        auth = knowledgeHeaders({ config, actor: req.obaritoActor, user: req.user });
      } catch {
        return res.status(401).json({ code: 'KNOWLEDGE_IDENTITY_REQUIRED' });
      }
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), config.knowledge.timeoutMs);
      let upstream;
      try {
        const url = new URL(
          `/v1/knowledge${renderPath(target, req.params)}`,
          config.knowledge.origin,
        );
        const query = req.url.indexOf('?');
        if (query >= 0) url.search = req.url.slice(query);
        upstream = await fetcher(url.href, {
          headers: { accept: JSON_TYPE, ...auth },
          redirect: 'error',
          signal: controller.signal,
        });
      } catch {
        return res.status(503).json({ code: 'KNOWLEDGE_UNAVAILABLE' });
      } finally {
        clearTimeout(timeout);
      }

      return readResponse(upstream, res);
    });
  };
  for (const path of PATHS) {
    read(path, path);
  }
  read('/contributors/me/contributions', '/contributors/me/contributions');

  const mutation = (
    route,
    target,
    { versioned = false, contributor = false, reviewer = false } = {},
  ) => {
    router.post(route, requireJwtAuth, requireAccount, requireSameOrigin, async (req, res) => {
      if (reviewer && !req.obaritoActor?.scopes?.includes('knowledge:review')) {
        return res.status(403).json({ code: 'KNOWLEDGE_REVIEW_FORBIDDEN' });
      }
      if (
        req.params.id &&
        !(route.startsWith('/contributions/') ? uuid7(req.params.id) : id(req.params.id))
      ) {
        return res.status(400).json({ code: 'INVALID_KNOWLEDGE_ID' });
      }
      const key = req.get('idempotency-key');
      const ifMatch = req.get('if-match');
      if (!key || !/^[A-Za-z0-9._:-]{16,128}$/.test(key)) {
        return res.status(400).json({ code: 'INVALID_IDEMPOTENCY_KEY' });
      }
      if (route === '/contributions/:id/consent' && ifMatch !== undefined) {
        return res.status(400).json({ code: 'KNOWLEDGE_IF_MATCH_UNSUPPORTED' });
      }
      if (versioned && (!ifMatch || !/^"\d+"$/.test(ifMatch))) {
        return res.status(412).json({ code: 'KNOWLEDGE_VERSION_REQUIRED' });
      }
      let auth;
      try {
        auth = knowledgeHeaders({
          config,
          actor: req.obaritoActor,
          user: req.user,
          contributor,
          reviewer,
        });
      } catch {
        return res.status(401).json({ code: 'KNOWLEDGE_IDENTITY_REQUIRED' });
      }

      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), config.knowledge.timeoutMs);
      let upstream;
      try {
        upstream = await fetcher(
          new URL(`/v1/knowledge${renderPath(target, req.params)}`, config.knowledge.origin).href,
          {
            method: 'POST',
            headers: {
              accept: JSON_TYPE,
              'content-type': JSON_TYPE,
              ...auth,
              'idempotency-key': key,
              ...(ifMatch ? { 'if-match': ifMatch } : {}),
            },
            body: JSON.stringify(req.body),
            redirect: 'error',
            signal: controller.signal,
          },
        );
      } catch {
        return res.status(503).json({ code: 'KNOWLEDGE_UNAVAILABLE' });
      } finally {
        clearTimeout(timeout);
      }
      return readResponse(upstream, res);
    });
  };

  mutation('/entities', '/entities', { contributor: true });
  mutation('/contributions', '/contributions', { contributor: true });
  mutation('/contributions/prepare', '/contributions/prepare', { contributor: true });
  mutation('/contributions/:id/consent', '/contributions/:id/consent', { contributor: true });
  mutation('/intake/text', '/intake/text', { contributor: true });
  mutation('/revisions/:id/reviews', '/revisions/:id/reviews', {
    versioned: true,
    reviewer: true,
  });
  mutation('/publications/:id/withdraw', '/publications/:id/withdraw', {
    versioned: true,
    reviewer: true,
  });

  return router;
};

module.exports = {
  createKnowledgeRouter,
  id,
};
