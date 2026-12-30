const crypto = require('crypto');
const express = require('express');
const {
  GenerationJobManager,
  createVoiceGateway,
  createVoiceContinuation,
  createVoiceService,
} = require('@librechat/api');
const { requireJwtAuth } = require('~/server/middleware');
const requireSameOrigin = require('~/server/middleware/requireSameOrigin');
const db = require('~/models');

const WORKER_SECRET_HEADER = 'x-livekit-worker-secret';

const durationSeconds = (value) => {
  const match = /^(\d+)(s|m|h)$/.exec(value ?? '');
  if (!match) return 300;
  const amount = Number(match[1]);
  const unit = { h: 3600, m: 60, s: 1 }[match[2]];
  return amount * unit;
};

const actor = (req) => ({
  userId: req.user?.id?.toString?.() ?? '',
  actorId: req.obaritoActor?.identityId ?? '',
  tenantId: req.obaritoActor?.tenantId ?? req.user?.tenantId ?? '',
  scopes: Array.isArray(req.obaritoActor?.scopes) ? req.obaritoActor.scopes : [],
});

const target = (req) => {
  const value = req.params.generationCreatedAt;
  return {
    conversationId: req.params.conversationId,
    generationCreatedAt:
      typeof value === 'string' && /^\d+$/.test(value) ? Number(value) : Number.NaN,
  };
};

const sendResult = (res, result) =>
  result.ok
    ? res.json(result.value)
    : res.status(result.error.status).json({
        error: {
          code: result.error.code,
          type: 'about:blank',
          ...(result.error.detail ? { detail: result.error.detail } : {}),
        },
      });

const validSecret = (provided, expected) => {
  if (typeof provided !== 'string' || !expected) return false;
  const left = Buffer.from(provided);
  const right = Buffer.from(expected);
  return left.length === right.length && crypto.timingSafeEqual(left, right);
};

const createService = (config, fetcher = fetch) => {
  const gateway = createVoiceGateway(
    {
      origin: config.gateway.origin,
      timeoutMs: config.gateway.timeoutMs,
      ttlSeconds: durationSeconds(config.voice?.tokenTtl),
    },
    fetcher,
  );
  const voice = createVoiceService({
    config: config.voice,
    store: {
      read: db.getConvoVoiceSession,
      readById: db.getConvoVoiceSessionById,
      create: db.createConvoVoiceSession,
      transition: db.transitionConvoVoiceSession,
    },
    conversation: async (userId, tenantId, conversationId) => {
      const owned = await db.getConvoOwnership(userId, conversationId, tenantId);
      return owned ? { ...owned, conversationId } : null;
    },
    generation: async (conversationId) => {
      const job = await GenerationJobManager.getJob(conversationId);
      if (!job) return null;
      return {
        createdAt: job.createdAt,
        status: job.status,
        userId: job.metadata.userId,
        tenantId: job.metadata.tenantId,
        conversationId: job.metadata.conversationId ?? conversationId,
      };
    },
    abort: async (conversationId, generationCreatedAt, session, actor) => {
      const [remote, generation] = await Promise.all([
        gateway.stop(actor, session.sessionId),
        GenerationJobManager.abortJob(conversationId, {
          expectedCreatedAt: generationCreatedAt,
          awaitProviderDrain: false,
        }),
      ]);
      return {
        success: remote.stopped && generation.success === true,
        failureReason: generation.failureReason,
      };
    },
    mint: async (input) => {
      const session = await gateway.create(
        {
          userId: input.userId,
          actorId: input.actorId,
          tenantId: input.tenantId,
          scopes: input.scopes ?? [],
        },
        {
          conversationId: input.conversationId,
          generationCreatedAt: input.generationCreatedAt,
        },
        {
          locale: input.locale,
          captureConsent: input.captureConsent === true,
          textFallbackConsent: input.textFallbackConsent === true,
          continuation: input.continuation,
        },
      );
      return {
        sessionId: session.sessionId,
        token: session.token,
        url: session.serverUrl,
        roomName: session.room,
      };
    },
    dispatch: (voiceActor, session) => gateway.dispatch(voiceActor, session.sessionId),
    state: (voiceActor, session) => gateway.state(voiceActor, session.sessionId),
    continuation: async (session) => {
      const [job, messages] = await Promise.all([
        GenerationJobManager.getJob(session.conversationId),
        db.getMessages(
          { user: session.userId, conversationId: session.conversationId },
          'messageId text content isCreatedByUser unfinished error status finish_reason citations actions',
          { limit: 32, sort: { createdAt: -1 } },
        ),
      ]);
      if (
        !job ||
        job.createdAt !== session.generationCreatedAt ||
        job.metadata.userId !== session.userId ||
        job.metadata.tenantId !== session.tenantId
      ) {
        return;
      }
      const turnId =
        job.metadata.userMessage?.messageId ?? job.metadata.responseMessageId ?? session.sessionId;
      return createVoiceContinuation({
        conversationId: session.conversationId,
        turnId,
        actor: {
          subjectId: session.actorId,
          tenantId: session.tenantId,
          scopes: session.actorScopes,
        },
        messages: messages.reverse(),
      });
    },
  });
  return voice;
};

const tokenTarget = async (req) => {
  const conversationId = req.body?.conversationId;
  const value = req.body?.generationCreatedAt;
  if (typeof conversationId !== 'string' || !conversationId || value === null) return;
  if (value !== undefined) {
    return {
      conversationId,
      generationCreatedAt:
        typeof value === 'number' || (typeof value === 'string' && /^\d+$/.test(value))
          ? Number(value)
          : Number.NaN,
      ...(req.body?.locale != null ? { locale: req.body.locale } : {}),
      ...(req.body?.captureConsent != null ? { captureConsent: req.body.captureConsent } : {}),
      ...(req.body?.textFallbackConsent != null
        ? { textFallbackConsent: req.body.textFallbackConsent }
        : {}),
    };
  }
  const job = await GenerationJobManager.getJob(conversationId);
  if (!job || !Number.isSafeInteger(job.createdAt)) return;
  return {
    conversationId,
    generationCreatedAt: job.createdAt,
    ...(req.body?.locale != null ? { locale: req.body.locale } : {}),
    ...(req.body?.captureConsent != null ? { captureConsent: req.body.captureConsent } : {}),
    ...(req.body?.textFallbackConsent != null
      ? { textFallbackConsent: req.body.textFallbackConsent }
      : {}),
  };
};

const createVoiceTokenRouter = ({ config, service, fetcher } = {}) => {
  if (!config) throw new Error('OBARITO voice compatibility adapter requires config');
  const voice = service ?? createService(config, fetcher);
  const router = express.Router();

  router.post('/platform/voice/token', requireJwtAuth, requireSameOrigin, async (req, res) => {
    try {
      const target = await tokenTarget(req);
      if (!target) {
        return res.status(400).json({
          error: { code: 'VOICE_REQUEST_INVALID', type: 'about:blank' },
        });
      }
      const result = await voice.create(actor(req), target);
      if (!result.ok) return sendResult(res, result);
      return res.json({ url: result.value.url, token: result.value.token });
    } catch (error) {
      console.error('OBARITO voice provider token failed', {
        name: typeof error?.name === 'string' ? error.name : 'UnknownError',
        code: typeof error?.code === 'string' ? error.code : undefined,
        message:
          typeof error?.message === 'string'
            ? error.message.slice(0, 500)
            : 'No provider exception detail',
      });
      return res.status(503).json({
        error: {
          code: 'VOICE_PROVIDER_UNAVAILABLE',
          type: 'about:blank',
          detail: {
            name:
              typeof error?.name === 'string'
                ? error.name.slice(0, 128)
                : 'UnknownError',
            code:
              typeof error?.code === 'string'
                ? error.code.slice(0, 128)
                : undefined,
            message:
              typeof error?.message === 'string'
                ? error.message.slice(0, 500)
                : 'No provider exception detail',
          },
        },
      });
    }
  });

  return router;
};

const createVoiceRouter = ({ config, service, fetcher } = {}) => {
  if (!config) throw new Error('OBARITO voice adapter requires config');
  const voice = service ?? createService(config, fetcher);
  const router = express.Router();

  const worker = (req, res, next) => {
    if (!config.voice || !validSecret(req.get(WORKER_SECRET_HEADER), config.voice.workerSecret)) {
      return res.status(401).json({
        error: { code: 'VOICE_WORKER_UNAUTHORIZED', type: 'about:blank' },
      });
    }
    return next();
  };

  router.post('/v1/voice/sessions', requireJwtAuth, async (req, res) => {
    const body = req.body ?? {};
    return sendResult(
      res,
      await voice.create(actor(req), {
        conversationId: body.conversationId,
        generationCreatedAt: body.generationCreatedAt,
        ...(body.locale != null ? { locale: body.locale } : {}),
        ...(body.captureConsent != null ? { captureConsent: body.captureConsent } : {}),
        ...(body.textFallbackConsent != null
          ? { textFallbackConsent: body.textFallbackConsent }
          : {}),
      }),
    );
  });

  router.get(
    '/v1/voice/sessions/:conversationId/:generationCreatedAt',
    requireJwtAuth,
    async (req, res) => sendResult(res, await voice.status(actor(req), target(req))),
  );

  router.post(
    '/v1/voice/sessions/:conversationId/:generationCreatedAt/dispatch',
    requireJwtAuth,
    async (req, res) => sendResult(res, await voice.dispatch(actor(req), target(req))),
  );

  router.post(
    '/v1/voice/sessions/:conversationId/:generationCreatedAt/stop',
    requireJwtAuth,
    async (req, res) => sendResult(res, await voice.stop(actor(req), target(req))),
  );

  router.post(
    '/v1/voice/sessions/:conversationId/:generationCreatedAt/cancel',
    requireJwtAuth,
    async (req, res) => sendResult(res, await voice.cancel(actor(req), target(req))),
  );

  router.post('/v1/voice/claims', worker, async (req, res) => {
    const sessionId = req.body?.sessionId;
    return sendResult(
      res,
      typeof sessionId === 'string'
        ? await voice.claim(sessionId)
        : {
            ok: false,
            error: { code: 'VOICE_REQUEST_INVALID', status: 400 },
          },
    );
  });

  router.post('/v1/voice/sessions/:sessionId/callback', worker, async (req, res) => {
    return sendResult(
      res,
      await voice.callback(req.params.sessionId, req.body?.revision, req.body?.event),
    );
  });

  return router;
};

module.exports = { createVoiceRouter, createVoiceTokenRouter, tokenTarget, validSecret };
