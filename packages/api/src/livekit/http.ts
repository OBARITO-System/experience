import { z } from 'zod';
import { logger } from '@librechat/data-schemas';
import type { TLiveKitConfig } from 'librechat-data-provider';
import type { Request, Response } from 'express';
import type { createVoiceSessionService, VoicePrincipal } from './service';
import type { VoiceSessionStore } from './session';
import { isWorkerSecretValid, WORKER_SECRET_HEADER } from './claim';
import { getSafeErrorMetadata } from '~/utils/errors';
import { readVoiceCallbackToken } from '~/crypto/jwt';
import { VoiceSessionError } from './types';

type Service = ReturnType<typeof createVoiceSessionService>;
type VoiceRequest = Omit<Request, 'config' | 'user'> & {
  user?: { id: string; tenantId?: string };
  config?: {
    speech?: { livekit?: TLiveKitConfig };
    endpoints?: { agents?: unknown };
    interfaceConfig?: unknown;
  };
};

const conversationIdSchema = z.string().min(1).max(128).regex(/^[A-Za-z0-9:_-]+$/);
const sessionIdSchema = z.string().uuid();
const createSchema = z
  .object({
    conversationId: conversationIdSchema.optional(),
    endpoint: z.literal('agents').optional(),
    agentId: z.string().min(1).max(128).optional(),
    model: z.string().min(1).max(256).optional(),
    voice: z.string().min(1).max(128).optional(),
  })
  .strict();
const bindSchema = z
  .object({
    generationCreatedAt: z.number().int().nonnegative().safe(),
  })
  .strict();

function principal(req: VoiceRequest): VoicePrincipal | null {
  return req.user?.id
    ? { userId: req.user.id, ...(req.user.tenantId && { tenantId: req.user.tenantId }) }
    : null;
}

function bearer(req: Request): string | null {
  const value = req.headers.authorization;
  if (typeof value !== 'string' || !value.startsWith('Bearer ')) return null;
  return value.slice(7);
}

function sendError(res: Response, error: unknown): void {
  if (error instanceof VoiceSessionError) {
    res.status(error.status).json({ code: error.code });
    return;
  }
  logger.error('[voice] Request failed', getSafeErrorMetadata(error));
  res.status(500).json({ code: 'VOICE_SESSION_FAILED' });
}

function sessionId(req: Request, res: Response): string | null {
  const parsed = sessionIdSchema.safeParse(req.params.sessionId);
  if (!parsed.success) {
    res.status(400).json({ code: 'VOICE_SESSION_INVALID_ID' });
    return null;
  }
  return parsed.data;
}

export function createVoiceSessionHandlers(service: Service) {
  return {
    create: async (req: Request, res: Response): Promise<void> => {
      const request = req as VoiceRequest;
      const actor = principal(request);
      if (!actor) {
        res.status(401).json({ code: 'VOICE_SESSION_UNAUTHORIZED' });
        return;
      }
      const parsed = createSchema.safeParse(req.body);
      const key = req.get('Idempotency-Key')?.trim();
      if (!parsed.success || !key || key.length > 128) {
        res.status(400).json({ code: 'VOICE_SESSION_INVALID_REQUEST' });
        return;
      }
      const config = request.config?.speech?.livekit;
      if (!config) {
        res.status(404).json({ code: 'VOICE_SESSION_NOT_CONFIGURED' });
        return;
      }
      try {
        const result = await service.create({
          principal: actor,
          idempotencyKey: key,
          conversationId: parsed.data.conversationId,
          endpoint: parsed.data.endpoint,
          agentId: parsed.data.agentId,
          model: parsed.data.model,
          voice: parsed.data.voice,
          config,
        });
        res.status(201).json(result);
      } catch (error) {
        sendError(res, error);
      }
    },
    status: async (req: Request, res: Response): Promise<void> => {
      const actor = principal(req as VoiceRequest);
      const id = sessionId(req, res);
      if (!actor || !id) {
        if (!actor) res.status(401).json({ code: 'VOICE_SESSION_UNAUTHORIZED' });
        return;
      }
      try {
        res.status(200).json(await service.status(id, actor));
      } catch (error) {
        sendError(res, error);
      }
    },
    stop: async (req: Request, res: Response): Promise<void> => {
      const request = req as VoiceRequest;
      const actor = principal(request);
      const id = sessionId(req, res);
      if (!actor || !id) {
        if (!actor) res.status(401).json({ code: 'VOICE_SESSION_UNAUTHORIZED' });
        return;
      }
      try {
        res.status(200).json(
          await service.stop(id, actor, {
            agents: request.config?.endpoints?.agents,
            appConfig: request.config,
            interfaceConfig: request.config?.interfaceConfig,
          }),
        );
      } catch (error) {
        if (error instanceof VoiceSessionError && error.code === 'VOICE_SESSION_STOP_IN_PROGRESS') {
          res.set('Retry-After', '1');
        }
        sendError(res, error);
      }
    },
    claim: async (req: Request, res: Response): Promise<void> => {
      const expected = process.env.LIVEKIT_WORKER_SECRET;
      if (!expected) {
        res.status(404).json({ code: 'VOICE_SESSION_NOT_CONFIGURED' });
        return;
      }
      if (!isWorkerSecretValid(req.headers[WORKER_SECRET_HEADER], expected)) {
        res.status(401).json({ code: 'VOICE_WORKER_UNAUTHORIZED' });
        return;
      }
      const parsed = sessionIdSchema.safeParse(
        req.body?.sessionId ?? req.params.sessionId,
      );
      if (!parsed.success) {
        res.status(400).json({ code: 'VOICE_SESSION_INVALID_ID' });
        return;
      }
      try {
        res.status(200).json(await service.claim(parsed.data));
      } catch (error) {
        sendError(res, error);
      }
    },
    bindGeneration: async (req: Request, res: Response): Promise<void> => {
      const id = sessionId(req, res);
      const token = bearer(req);
      const parsed = bindSchema.safeParse(req.body);
      if (!id || !token || !parsed.success) {
        if (!res.headersSent) res.status(400).json({ code: 'VOICE_CALLBACK_INVALID_REQUEST' });
        return;
      }
      try {
        res
          .status(200)
          .json(await service.bindGeneration(id, token, parsed.data.generationCreatedAt));
      } catch (error) {
        sendError(res, error);
      }
    },
  };
}

export function createVoiceSessionRequestFence(store: VoiceSessionStore) {
  return async (
    req: Request,
    res: Response,
    next: (error?: unknown) => void,
  ): Promise<void> => {
    const token = bearer(req);
    if (!token) return next();
    const callback = readVoiceCallbackToken(token);
    if (!callback) return next();
    try {
      const record = await store.get(callback.sessionId);
      if (
        !record ||
        record.userId !== callback.userId ||
        (record.tenantId || undefined) !== callback.tenantId ||
        record.conversationId !== callback.conversationId ||
        record.revision !== callback.revision ||
        (record.status !== 'starting' && record.status !== 'active')
      ) {
        res.status(409).json({ code: 'VOICE_SESSION_STALE_CALLBACK' });
        return;
      }
      next();
    } catch (error) {
      next(error);
    }
  };
}
