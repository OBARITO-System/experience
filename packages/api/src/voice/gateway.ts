import { Buffer } from 'node:buffer';
import { createHash } from 'node:crypto';
import type { VoiceContinuation } from './continuation';

const SCHEMA_VERSION = '1.1.0';

type Fetch = typeof globalThis.fetch;

const ERROR_CODE = /^[A-Za-z0-9_.-]{1,128}$/;

export class VoiceGatewayRequestError extends Error {
  constructor(
    readonly status: number,
    readonly upstreamCode?: string,
    readonly upstreamDetail?: string,
  ) {
    super(
      `Voice gateway request failed with ${status}${upstreamCode ? ` (${upstreamCode})` : ''}${
        upstreamDetail ? `: ${upstreamDetail}` : ''
      }`,
    );
    this.name = 'VoiceGatewayRequestError';
  }
}

export interface VoiceGatewayConfig {
  origin: string;
  timeoutMs: number;
  ttlSeconds: number;
}

export interface VoiceGatewayTarget {
  conversationId: string;
  generationCreatedAt: number;
}

export interface VoiceActor {
  userId: string;
  actorId: string;
  tenantId: string;
  scopes: string[];
}

export interface VoiceGatewayCreate {
  sessionId: string;
  room: string;
  serverUrl: string;
  token: string;
  status?: string;
}

export interface VoiceGatewayDispatch {
  status: 'accepted';
  sessionId: string;
  room: string;
  workerIdentity: string;
  state: string;
}

export interface VoiceGatewayReadiness {
  status: string;
  room: string;
  workerIdentity: string;
  dispatchAccepted: boolean;
  roomJoined: boolean;
  sttReady: boolean;
  ttsReady: boolean;
  modelReady: boolean;
  heartbeatFresh: boolean;
  heartbeatAt?: number;
}

export interface VoiceGateway {
  create(
    actor: VoiceActor,
    target: VoiceGatewayTarget,
    options: {
      locale?: string;
      captureConsent: boolean;
      textFallbackConsent: boolean;
      continuation?: VoiceContinuation;
    },
  ): Promise<VoiceGatewayCreate>;
  dispatch(actor: VoiceActor, sessionId: string): Promise<VoiceGatewayDispatch>;
  state(actor: VoiceActor, sessionId: string): Promise<VoiceGatewayReadiness>;
  stop(actor: VoiceActor, sessionId: string): Promise<{ stopped: boolean }>;
}

const actorPayload = (actor: VoiceActor) => ({
  subjectId: actor.actorId,
  tenantId: actor.tenantId,
  scopes: actor.scopes,
});

const voiceScopes = (scopes: readonly string[], captureConsent: boolean) => {
  if (!captureConsent || !scopes.includes('inference:answer')) return scopes;
  return [...new Set([...scopes, 'voice:session'])];
};

const voiceActorPayload = (actor: VoiceActor, captureConsent: boolean) => ({
  ...actorPayload(actor),
  scopes: voiceScopes(actor.scopes, captureConsent),
});

const object = (value: unknown): Record<string, unknown> | undefined =>
  value != null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;

const text = (value: unknown): string | undefined =>
  typeof value === 'string' && value.length > 0 && value.length <= 256 ? value : undefined;

const token = (value: unknown): string | undefined =>
  typeof value === 'string' && value.length > 0 && value.length <= 4096 ? value : undefined;

const boolean = (value: unknown): boolean => value === true;

const number = (value: unknown): number | undefined =>
  typeof value === 'number' && Number.isFinite(value) ? value : undefined;

const protocolUrl = (origin: string, path: string): string => new URL(path, origin).href;

const participantIdentity = (tenantId: string, actorId: string) =>
  `voice-${createHash('sha256').update(`${tenantId}:${actorId}`).digest('hex').slice(0, 32)}`;

const participantToken = (token: string, room: string, tenantId: string, actorId: string): void => {
  let claims: Record<string, unknown>;
  try {
    claims = JSON.parse(Buffer.from(token.split('.')[1] ?? '', 'base64url').toString('utf8'));
  } catch {
    throw new Error('Voice gateway returned an invalid participant token');
  }
  const grants = object(claims.video);
  if (
    claims.sub !== participantIdentity(tenantId, actorId) ||
    grants?.room !== room ||
    grants?.roomJoin !== true ||
    grants?.canPublish !== true ||
    grants?.canSubscribe !== true ||
    grants?.canPublishData === true ||
    grants?.roomAdmin === true ||
    grants?.roomRecord === true ||
    !Array.isArray(grants?.canPublishSources) ||
    grants.canPublishSources.length !== 1 ||
    grants.canPublishSources[0] !== 'microphone'
  ) {
    throw new Error('Voice gateway returned an invalid participant grant');
  }
};

export function createVoiceGateway(
  config: VoiceGatewayConfig,
  fetcher: Fetch = fetch,
): VoiceGateway {
  const call = async (
    path: string,
    body: Record<string, unknown>,
  ): Promise<Record<string, unknown>> => {
    const response = await fetcher(protocolUrl(config.origin, path), {
      method: 'POST',
      headers: { accept: 'application/json', 'content-type': 'application/json' },
      body: JSON.stringify(body),
      redirect: 'error',
      signal: AbortSignal.timeout(config.timeoutMs),
    });
    let value: Record<string, unknown> | undefined;
    try {
      value = object(await response.json());
    } catch {
      value = undefined;
    }
    if (!response.ok) {
      const upstreamCode =
        typeof value?.code === 'string' && ERROR_CODE.test(value.code) ? value.code : undefined;
      const upstreamDetail =
        typeof value?.detail === 'string' && value.detail.length <= 512 ? value.detail : undefined;
      throw new VoiceGatewayRequestError(response.status, upstreamCode, upstreamDetail);
    }
    if (!value) throw new Error('Voice gateway returned an invalid response');
    return value;
  };

  return {
    async create(actor, target, options) {
      const continuation = options.continuation
        ? {
            ...options.continuation,
            schemaVersion: '1.0.0' as const,
            actor: {
              subjectId: options.continuation.actor.subjectId,
              tenantId: options.continuation.actor.tenantId,
            },
          }
        : undefined;
      const body = await call('/v1/voice/sessions', {
        schemaVersion: SCHEMA_VERSION,
        actor: voiceActorPayload(actor, options.captureConsent),
        conversationId: target.conversationId,
        generationId: String(target.generationCreatedAt),
        locale: options.locale ?? 'en',
        captureConsent: options.captureConsent,
        ttlSeconds: config.ttlSeconds,
        textFallbackConsent: options.textFallbackConsent,
        ...(continuation ? { continuation } : {}),
      });
      const sessionId = text(body.sessionId);
      const room = text(body.room);
      const serverUrl = text(body.serverUrl);
      const participant = token(body.token);
      if (!sessionId || !room || !serverUrl || !participant) {
        throw new Error('Voice gateway returned an incomplete session');
      }
      participantToken(participant, room, actor.tenantId, actor.actorId);
      return {
        sessionId,
        room,
        serverUrl,
        token: participant,
        ...(text(body.status) ? { status: text(body.status) } : {}),
      };
    },
    async dispatch(actor, sessionId) {
      const body = await call(`/v1/voice/sessions/${encodeURIComponent(sessionId)}/dispatch`, {
        actor: voiceActorPayload(actor, true),
      });
      const room = text(body.room);
      const workerIdentity = text(body.workerIdentity);
      const state = text(body.state);
      if (body.status !== 'accepted' || !room || !workerIdentity || !state) {
        throw new Error('Voice gateway returned an incomplete dispatch');
      }
      return { status: 'accepted', sessionId, room, workerIdentity, state };
    },
    async state(actor, sessionId) {
      const body = await call(`/v1/voice/sessions/${encodeURIComponent(sessionId)}/state`, {
        actor: voiceActorPayload(actor, true),
      });
      const room = text(body.room);
      const status = text(body.status);
      const workerIdentity = text(body.workerIdentity);
      if (!room || !status || !workerIdentity) {
        throw new Error('Voice gateway returned an incomplete state');
      }
      return {
        status,
        room,
        workerIdentity,
        dispatchAccepted: boolean(body.dispatchAccepted),
        roomJoined: boolean(body.roomJoined),
        sttReady: boolean(body.sttReady),
        ttsReady: boolean(body.ttsReady),
        modelReady: boolean(body.modelReady),
        heartbeatFresh: boolean(body.heartbeatFresh),
        ...(number(body.heartbeatAt) != null ? { heartbeatAt: number(body.heartbeatAt) } : {}),
      };
    },
    async stop(actor, sessionId) {
      const body = await call(`/v1/voice/sessions/${encodeURIComponent(sessionId)}/stop`, {
        actor: voiceActorPayload(actor, true),
      });
      return { stopped: body.stopped === true };
    },
  };
}
