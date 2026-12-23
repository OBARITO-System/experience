import { randomUUID } from 'node:crypto';
import { EModelEndpoint, Time } from 'librechat-data-provider';
import type { TLiveKitConfig } from 'librechat-data-provider';
import type { VoiceSessionRecord, VoiceSessionView } from './types';
import type { StopGenerationResult } from '~/agents/stop';
import type { DistributedLock } from '~/cache/lock';
import type { GenerationJob } from '~/types/stream';
import type { VoiceSessionStore } from './session';
import { generateVoiceCallbackToken, verifyVoiceCallbackToken } from '~/crypto/jwt';
import { deriveRoomName, isLiveKitEnabled, mintRoomToken } from './token';
import { VoiceSessionError, voiceSessionView } from './types';

const DEFAULT_MAX_SESSION_DURATION = 1800;
const CREATE_LOCK_TTL_MS = 10_000;
const CREATE_LOCK_ATTEMPTS = 25;

export interface VoicePrincipal {
  userId: string;
  tenantId?: string;
}

type Ownership = { tenantId?: string | null; subagentThread?: unknown };

export interface VoiceSessionServiceDeps {
  store: VoiceSessionStore;
  lock: DistributedLock;
  jobs: { getJob: (conversationId: string) => Promise<GenerationJob | null> };
  getConvoOwnership: (
    userId: string,
    conversationId: string,
    tenantId?: string | null,
  ) => Promise<Ownership | null>;
  stop: (
    record: VoiceSessionRecord,
    job: GenerationJob,
    context?: { agents?: unknown; appConfig?: unknown; interfaceConfig?: unknown },
  ) => Promise<StopGenerationResult>;
  mintToken?: typeof mintRoomToken;
  isConfigured?: typeof isLiveKitEnabled;
  now?: () => number;
  uuid?: () => string;
  issueCallbackToken?: typeof generateVoiceCallbackToken;
  verifyCallbackToken?: typeof verifyVoiceCallbackToken;
  sleep?: (ms: number) => Promise<void>;
}

export interface CreateVoiceSessionInput {
  principal: VoicePrincipal;
  idempotencyKey: string;
  conversationId?: string;
  endpoint?: string;
  agentId?: string;
  model?: string;
  voice?: string;
  config: TLiveKitConfig;
}

export type VoiceStopContext = {
  agents?: unknown;
  appConfig?: unknown;
  interfaceConfig?: unknown;
};

export type VoiceSessionCreation = VoiceSessionView & {
  token: string;
  url: string;
};

export type VoiceWorkerClaim = Pick<
  VoiceSessionRecord,
  | 'userId'
  | 'tenantId'
  | 'conversationId'
  | 'endpoint'
  | 'agentId'
  | 'model'
  | 'voice'
  | 'stt'
  | 'tts'
  | 'turnDetection'
> & {
  callbackToken: string;
};

export interface VoiceSessionService {
  create(input: CreateVoiceSessionInput): Promise<VoiceSessionCreation>;
  status(sessionId: string, principal: VoicePrincipal): Promise<VoiceSessionView>;
  claim(sessionId: string): Promise<VoiceWorkerClaim>;
  bindGeneration(
    sessionId: string,
    token: string,
    expectedGenerationCreatedAt: number,
  ): Promise<VoiceSessionView>;
  stop(
    sessionId: string,
    principal: VoicePrincipal,
    context?: VoiceStopContext,
  ): Promise<VoiceSessionView>;
}

const delay = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

function isOwned(job: GenerationJob, principal: VoicePrincipal): boolean {
  return (
    job.metadata?.userId === principal.userId &&
    (job.metadata?.tenantId == null || job.metadata.tenantId === principal.tenantId)
  );
}

function assertPrincipal(record: VoiceSessionRecord, principal: VoicePrincipal): void {
  if (
    record.userId !== principal.userId ||
    (record.tenantId || undefined) !== (principal.tenantId || undefined)
  ) {
    throw new VoiceSessionError(
      'VOICE_SESSION_FORBIDDEN',
      403,
      'Voice session is not owned by this principal',
    );
  }
}

function assertActive(record: VoiceSessionRecord): void {
  if (record.status === 'stopped' || record.status === 'failed') {
    throw new VoiceSessionError(
      'VOICE_SESSION_NOT_ACTIVE',
      409,
      'Voice session is no longer active',
    );
  }
}

function bindingScope(principal: VoicePrincipal, idempotencyKey: string): string {
  return `${principal.tenantId ?? ''}:${principal.userId}:${idempotencyKey}`;
}

export function createVoiceSessionService(deps: VoiceSessionServiceDeps): VoiceSessionService {
  const now = deps.now ?? Date.now;
  const uuid = deps.uuid ?? randomUUID;
  const issue = deps.issueCallbackToken ?? generateVoiceCallbackToken;
  const verify = deps.verifyCallbackToken ?? verifyVoiceCallbackToken;
  const mint = deps.mintToken ?? mintRoomToken;
  const configured = deps.isConfigured ?? isLiveKitEnabled;
  const sleep = deps.sleep ?? delay;

  async function read(recordId: string): Promise<VoiceSessionRecord> {
    const record = await deps.store.get(recordId);
    if (!record) {
      throw new VoiceSessionError('VOICE_SESSION_NOT_FOUND', 404, 'Voice session was not found');
    }
    return record;
  }

  async function acquireCreateLock(scope: string): Promise<string> {
    for (let attempt = 0; attempt < CREATE_LOCK_ATTEMPTS; attempt++) {
      const token = await deps.lock.acquire(`voice:create:${scope}`, CREATE_LOCK_TTL_MS);
      if (token) return token;
      if (attempt + 1 < CREATE_LOCK_ATTEMPTS) await sleep(10);
    }
    throw new VoiceSessionError(
      'VOICE_SESSION_CREATE_IN_PROGRESS',
      409,
      'A matching voice session is still being created',
    );
  }

  async function resolveConversation(
    principal: VoicePrincipal,
    requested: string | undefined,
  ): Promise<{ conversationId: string; job: GenerationJob | null }> {
    if (!requested || requested === 'new') {
      return { conversationId: uuid(), job: null };
    }
    const [ownership, job] = await Promise.all([
      deps.getConvoOwnership(principal.userId, requested, principal.tenantId),
      deps.jobs.getJob(requested),
    ]);
    if (
      ownership &&
      (ownership.tenantId || undefined) !== (principal.tenantId || undefined)
    ) {
      throw new VoiceSessionError(
        'VOICE_SESSION_FORBIDDEN',
        403,
        'Conversation belongs to another tenant',
      );
    }
    if (ownership?.subagentThread != null) {
      throw new VoiceSessionError(
        'VOICE_SESSION_FORBIDDEN',
        403,
        'Voice sessions cannot attach to child conversations',
      );
    }
    if (job && !isOwned(job, principal)) {
      throw new VoiceSessionError(
        'VOICE_SESSION_FORBIDDEN',
        403,
        'Conversation generation is owned by another principal',
      );
    }
    if (!ownership && !job) {
      throw new VoiceSessionError(
        'VOICE_SESSION_FORBIDDEN',
        403,
        'Conversation is not owned by this principal',
      );
    }
    return {
      conversationId: requested,
      job:
        job && (job.status === 'running' || job.status === 'requires_action') && isOwned(job, principal)
          ? job
          : null,
    };
  }

  async function create(input: CreateVoiceSessionInput) {
    if (!configured(input.config)) {
      throw new VoiceSessionError(
        'VOICE_SESSION_UNAVAILABLE',
        503,
        'Voice sessions are not configured',
      );
    }
    const scope = bindingScope(input.principal, input.idempotencyKey);
    const lock = await acquireCreateLock(scope);
    try {
      const binding = await deps.store.getBinding(scope);
      if (binding) {
        if (
          binding.userId !== input.principal.userId ||
          (binding.tenantId || undefined) !== (input.principal.tenantId || undefined) ||
          (input.conversationId &&
            input.conversationId !== 'new' &&
            binding.conversationId !== input.conversationId)
        ) {
          throw new VoiceSessionError(
            'VOICE_SESSION_CONFLICT',
            409,
            'Idempotency key was reused for another voice target',
          );
        }
        const existing = await deps.store.get(binding.sessionId);
        if (existing && existing.status !== 'failed' && existing.expiresAt > now()) {
          assertPrincipal(existing, input.principal);
          const minted = await mint({
            userId: existing.userId,
            conversationId: existing.conversationId,
            sessionId: existing.sessionId,
            config: input.config,
          });
          return { ...voiceSessionView(existing), token: minted.token, url: minted.url };
        }
      }

      const { conversationId, job } = await resolveConversation(
        input.principal,
        input.conversationId,
      );
      const timestamp = now();
      const maxSessionDuration =
        input.config.maxSessionDuration ?? DEFAULT_MAX_SESSION_DURATION;
      const sessionId = uuid();
      const record: VoiceSessionRecord = {
        sessionId,
        userId: input.principal.userId,
        tenantId: input.principal.tenantId,
        conversationId,
        ...(job && { generationCreatedAt: job.createdAt }),
        roomName: deriveRoomName(input.principal.userId, conversationId),
        endpoint: EModelEndpoint.agents,
        ...(input.agentId && { agentId: input.agentId }),
        ...(input.model && { model: input.model }),
        ...(input.voice && { voice: input.voice }),
        status: 'starting',
        revision: 0,
        createdAt: timestamp,
        updatedAt: timestamp,
        expiresAt: timestamp + (maxSessionDuration + Time.FIVE_MINUTES / 1000) * 1000,
        maxSessionDuration,
        ...(input.config.stt && { stt: input.config.stt }),
        ...(input.config.tts && { tts: input.config.tts }),
        ...(input.config.turnDetection && { turnDetection: input.config.turnDetection }),
      };
      const minted = await mint({
        userId: record.userId,
        conversationId: record.conversationId,
        sessionId: record.sessionId,
        config: input.config,
      });
      await deps.store.set(record);
      await deps.store.setBinding(
        scope,
        {
          sessionId,
          userId: record.userId,
          tenantId: record.tenantId,
          conversationId: record.conversationId,
        },
        record.expiresAt - timestamp,
      );
      return { ...voiceSessionView(record), token: minted.token, url: minted.url };
    } finally {
      await deps.lock.release(`voice:create:${scope}`, lock);
    }
  }

  async function status(sessionId: string, principal: VoicePrincipal): Promise<VoiceSessionView> {
    const record = await read(sessionId);
    assertPrincipal(record, principal);
    return voiceSessionView(record);
  }

  async function claim(sessionId: string) {
    const owner = await deps.lock.acquire(`voice:session:${sessionId}`, CREATE_LOCK_TTL_MS);
    if (!owner) {
      throw new VoiceSessionError(
        'VOICE_SESSION_CONFLICT',
        409,
        'Voice session is being updated',
      );
    }
    try {
      const record = await read(sessionId);
      assertActive(record);
      if (record.claimedAt != null || record.status !== 'starting') {
        throw new VoiceSessionError(
          'VOICE_SESSION_CONFLICT',
          409,
          'Voice session was already claimed',
        );
      }
      const updated: VoiceSessionRecord = {
        ...record,
        claimedAt: now(),
        updatedAt: now(),
        revision: record.revision + 1,
      };
      await deps.store.set(updated);
      return {
        userId: updated.userId,
        tenantId: updated.tenantId,
        conversationId: updated.conversationId,
        endpoint: updated.endpoint,
        agentId: updated.agentId,
        model: updated.model,
        voice: updated.voice,
        callbackToken: issue(
          {
            userId: updated.userId,
            tenantId: updated.tenantId,
            sessionId: updated.sessionId,
            conversationId: updated.conversationId,
            revision: updated.revision,
          },
          `${updated.maxSessionDuration}s`,
        ),
        stt: updated.stt,
        tts: updated.tts,
        turnDetection: updated.turnDetection,
      };
    } finally {
      await deps.lock.release(`voice:session:${sessionId}`, owner);
    }
  }

  async function bindGeneration(
    sessionId: string,
    token: string,
    expectedGenerationCreatedAt: number,
  ): Promise<VoiceSessionView> {
    const job = await deps.jobs.getJob((await read(sessionId)).conversationId);
    if (!job || job.createdAt !== expectedGenerationCreatedAt) {
      throw new VoiceSessionError(
        'VOICE_SESSION_STALE_CALLBACK',
        409,
        'Voice callback no longer names the owned generation',
      );
    }
    const owner = await deps.lock.acquire(`voice:session:${sessionId}`, CREATE_LOCK_TTL_MS);
    if (!owner) {
      throw new VoiceSessionError(
        'VOICE_SESSION_STALE_CALLBACK',
        409,
        'Voice callback raced with session cancellation',
      );
    }
    try {
      const record = await read(sessionId);
      if (!isOwned(job, { userId: record.userId, tenantId: record.tenantId })) {
        throw new VoiceSessionError(
          'VOICE_SESSION_FORBIDDEN',
          403,
          'Generation is not owned by the voice session principal',
        );
      }
      if (
        !verify(token, {
          userId: record.userId,
          tenantId: record.tenantId,
          sessionId: record.sessionId,
          conversationId: record.conversationId,
          revision: record.revision,
        })
      ) {
        throw new VoiceSessionError(
          'VOICE_SESSION_STALE_CALLBACK',
          409,
          'Voice callback token is stale',
        );
      }
      assertActive(record);
      if (
        record.generationCreatedAt != null &&
        record.generationCreatedAt !== expectedGenerationCreatedAt
      ) {
        throw new VoiceSessionError(
          'VOICE_SESSION_STALE_CALLBACK',
          409,
          'Voice session generation was replaced',
        );
      }
      const updated: VoiceSessionRecord = {
        ...record,
        generationCreatedAt: job.createdAt,
        status: 'active',
        updatedAt: now(),
      };
      await deps.store.set(updated);
      return voiceSessionView(updated);
    } finally {
      await deps.lock.release(`voice:session:${sessionId}`, owner);
    }
  }

  async function stop(
    sessionId: string,
    principal: VoicePrincipal,
    context?: VoiceStopContext,
  ): Promise<VoiceSessionView> {
    const owner = await deps.lock.acquire(`voice:session:${sessionId}`, CREATE_LOCK_TTL_MS);
    if (!owner) {
      throw new VoiceSessionError(
        'VOICE_SESSION_STOP_IN_PROGRESS',
        409,
        'Voice session stop is already in progress',
      );
    }
    let stopping: VoiceSessionRecord;
    try {
      const record = await read(sessionId);
      assertPrincipal(record, principal);
      if (record.status === 'stopped') return voiceSessionView(record);
      if (record.status === 'stopping') {
        throw new VoiceSessionError(
          'VOICE_SESSION_STOP_IN_PROGRESS',
          409,
          'Voice session stop is already in progress',
        );
      }
      stopping = {
        ...record,
        status: 'stopping',
        revision: record.revision + 1,
        updatedAt: now(),
      };
      await deps.store.set(stopping);
    } finally {
      await deps.lock.release(`voice:session:${sessionId}`, owner);
    }

    let generationState: VoiceSessionView['generationState'] = 'absent';
    try {
      if (stopping.generationCreatedAt != null) {
        const job = await deps.jobs.getJob(stopping.conversationId);
        if (!job) {
          generationState = 'already_settled';
        } else if (job.createdAt !== stopping.generationCreatedAt) {
          generationState = 'replaced';
        } else if (!isOwned(job, principal)) {
          throw new VoiceSessionError(
            'VOICE_SESSION_FORBIDDEN',
            403,
            'Generation is not owned by this principal',
          );
        } else {
          const result = await deps.stop(stopping, job, context);
          if (result.ok) generationState = 'aborted';
          else if (result.error.code === 'run_replaced') generationState = 'replaced';
          else if (result.error.code === 'already_settled') generationState = 'already_settled';
          else if (result.error.code === 'unauthorized') {
            throw new VoiceSessionError(
              'VOICE_SESSION_FORBIDDEN',
              403,
              'Generation stop was not authorized',
            );
          } else {
            throw new VoiceSessionError(
              'VOICE_SESSION_CONFLICT',
              409,
              `Generation stop was refused: ${result.error.code}`,
            );
          }
        }
      }
    } catch (error) {
      await markStopped(stopping, 'failed');
      throw error;
    }
    return markStopped(stopping, 'stopped', generationState);
  }

  async function markStopped(
    stopping: VoiceSessionRecord,
    status: 'stopped' | 'failed',
    generationState?: VoiceSessionView['generationState'],
  ): Promise<VoiceSessionView> {
    let owner: string | null = null;
    for (let attempt = 0; attempt < CREATE_LOCK_ATTEMPTS && !owner; attempt++) {
      owner = await deps.lock.acquire(`voice:session:${stopping.sessionId}`, CREATE_LOCK_TTL_MS);
      if (!owner && attempt + 1 < CREATE_LOCK_ATTEMPTS) await sleep(10);
    }
    if (!owner) {
      throw new VoiceSessionError(
        'VOICE_SESSION_STOP_IN_PROGRESS',
        409,
        'Voice session stop could not be finalized',
      );
    }
    try {
      const current = await read(stopping.sessionId);
      if (current.revision !== stopping.revision || current.status !== 'stopping') {
        return voiceSessionView(current);
      }
      const updated: VoiceSessionRecord = {
        ...current,
        status,
        revision: current.revision + 1,
        updatedAt: now(),
      };
      await deps.store.set(updated);
      return { ...voiceSessionView(updated), generationState };
    } finally {
      await deps.lock.release(`voice:session:${stopping.sessionId}`, owner);
    }
  }

  return { create, status, claim, bindGeneration, stop };
}
