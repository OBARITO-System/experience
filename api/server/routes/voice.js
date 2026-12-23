const express = require('express');
const {
  GenerationJobManager,
  createDistributedLock,
  createVoiceSessionHandlers,
  createVoiceSessionService,
  createVoiceSessionStore,
  ioredisClient,
  stopGeneration,
} = require('@librechat/api');
const { configMiddleware, checkBan, requireJwtAuth, uaParser } = require('~/server/middleware');
const { getConvoOwnership } = require('~/models');
const stop = require('~/server/services/Agents/stop');

const router = express.Router();
const service = createVoiceSessionService({
  store: createVoiceSessionStore(),
  lock: createDistributedLock({ redisClient: ioredisClient }),
  jobs: GenerationJobManager,
  getConvoOwnership,
  stop: (record, job, context) =>
    stopGeneration(
      {
        streamId: record.conversationId,
        job,
        user: { id: record.userId, ...(record.tenantId && { tenantId: record.tenantId }) },
        generationCreatedAt: record.generationCreatedAt,
        agents: context?.agents,
        appConfig: context?.appConfig,
        interfaceConfig: context?.interfaceConfig,
      },
      { ...stop, jobs: GenerationJobManager },
    ),
});
const handlers = createVoiceSessionHandlers(service);

router.post('/sessions/claim', handlers.claim);
router.post('/sessions/:sessionId/generation', requireJwtAuth, handlers.bindGeneration);
router.use(requireJwtAuth);
router.use(configMiddleware);
router.use(checkBan);
router.use(uaParser);
router.post('/sessions', handlers.create);
router.get('/sessions/:sessionId', handlers.status);
router.post('/sessions/:sessionId/stop', handlers.stop);
router.post('/sessions/:sessionId/cancel', handlers.stop);

module.exports = router;
