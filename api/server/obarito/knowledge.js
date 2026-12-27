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
  '/sources/:id',
  '/revisions/:id',
  '/reviews/:id',
  '/publications/:id',
  '/projections/:id',
]);

const id = (value) => typeof value === 'string' && /^[A-Za-z0-9._:-]{1,128}$/.test(value);

const renderPath = (template, params) =>
  template.replace(/:([a-z]+)/g, (_match, key) => encodeURIComponent(params[key]));

const safeCookie = (req) => {
  const value = req.headers.cookie ? cookies.parse(req.headers.cookie)[COOKIE] : undefined;
  return typeof value === 'string' && value ? `${COOKIE}=${value}` : undefined;
};

const readResponse = async (upstream, res) => {
  if (upstream.status === 404) return res.status(404).json({ code: 'KNOWLEDGE_NOT_FOUND' });
  if (upstream.status === 409 || upstream.status === 412) {
    return res.status(upstream.status).json({ code: 'KNOWLEDGE_VERSION_CONFLICT' });
  }
  if (upstream.status === 401 || upstream.status === 403) {
    return res.status(403).json({ code: 'KNOWLEDGE_ACCESS_DENIED' });
  }
  if (!upstream.ok) return res.status(503).json({ code: 'KNOWLEDGE_UNAVAILABLE' });

  let body;
  try {
    body = await upstream.json();
  } catch {
    return res.status(502).json({ code: 'INVALID_KNOWLEDGE_RESPONSE' });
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

  for (const path of PATHS) {
    router.get(path, requireJwtAuth, async (req, res) => {
      if (!id(req.params.id)) return res.status(400).json({ code: 'INVALID_KNOWLEDGE_ID' });

      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), config.knowledge.timeoutMs);
      let upstream;
      try {
        upstream = await fetcher(
          new URL(`/v1/knowledge${renderPath(path, req.params)}`, config.knowledge.origin).href,
          {
            headers: { accept: JSON_TYPE },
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
  }

  const mutation = (route, target) => {
    router.post(route, requireJwtAuth, requireAccount, requireSameOrigin, async (req, res) => {
      if (req.params.id && !id(req.params.id)) {
        return res.status(400).json({ code: 'INVALID_KNOWLEDGE_ID' });
      }
      const key = req.get('idempotency-key');
      const ifMatch = req.get('if-match');
      if (!key || !/^[A-Za-z0-9._:-]{16,128}$/.test(key)) {
        return res.status(400).json({ code: 'INVALID_IDEMPOTENCY_KEY' });
      }
      if (target.includes(':id') && (!ifMatch || !/^"\d+"$/.test(ifMatch))) {
        return res.status(412).json({ code: 'KNOWLEDGE_VERSION_REQUIRED' });
      }
      let auth;
      try {
        auth = knowledgeHeaders({
          config,
          actor: req.obaritoActor,
          user: req.user,
          contributor: ['/entities', '/contributions', '/intake/text'].includes(route),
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

  mutation('/entities', '/entities');
  mutation('/contributions', '/contributions');
  mutation('/intake/text', '/intake/text');
  mutation('/revisions/:id/reviews', '/revisions/:id/reviews');
  mutation('/publications/:id/withdraw', '/publications/:id/withdraw');

  return router;
};

module.exports = {
  createKnowledgeRouter,
  id,
};
