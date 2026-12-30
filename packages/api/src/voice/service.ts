import { randomUUID } from 'node:crypto';
import type { ConversationVoiceStatus, IConversationVoiceSession } from '@librechat/data-schemas';
import type { VoiceActor, VoiceGatewayDispatch, VoiceGatewayReadiness } from './gateway';
import type { MintVoiceTokenInput, MintedVoiceToken, VoiceTokenConfig } from './token';
import type { VoiceContinuation } from './continuation';
import { VoiceGatewayRequestError } from './gateway';

export type { VoiceActor } from './gateway';

export type VoiceErrorCode =
  | 'VOICE_NOT_CONFIGURED'
  | 'VOICE_REQUEST_INVALID'
  | 'VOICE_CONVERSATION_FORBIDDEN'
  | 'VOICE_GENERATION_NOT_ACTIVE'
  | 'VOICE_GENERATION_REPLACED'
  | 'VOICE_SESSION_NOT_FOUND'
  | 'VOICE_SESSION_STALE'
  | 'VOICE_SESSION_ACTIVE'
  | 'VOICE_PROVIDER_REJECTED'
  | 'VOICE_PROVIDER_UNAVAILABLE';

export type VoiceResult<T> =
  | { ok: true; value: T }
  | { ok: false; error: { code: VoiceErrorCode; status: number; detail?: string } };

export interface VoiceTarget {
  conversationId: string;
  generationCreatedAt: number;
  locale?: string;
  captureConsent?: boolean;
  textFallbackConsent?: boolean;
}

interface Generation {
  createdAt: number;
  userId: string;
  tenantId?: string;
  conversationId?: string;
  status: 'running' | 'requires_action' | 'complete' | 'error' | 'aborted';
}

interface Conversation {
  user: string;
  tenantId?: string;
  conversationId: string;
}

export interface VoiceStore {
  read(
    userId: string,
    tenantId: string,
    conversationId: string,
  ): Promise<IConversationVoiceSession | null>;
  readById(sessionId: string): Promise<IConversationVoiceSession | null>;
  create(
    userId: string,
    tenantId: string,
    conversationId: string,
    value: IConversationVoiceSession,
  ): Promise<{ created: boolean; value: IConversationVoiceSession } | null>;
  transition(input: {
    sessionId: string;
    userId: string;
    tenantId: string;
    conversationId: string;
    generationCreatedAt: number;
    revision: number;
    from: ConversationVoiceStatus[];
    to: ConversationVoiceStatus;
    updatedAt: number;
  }): Promise<IConversationVoiceSession | null>;
}

export interface VoiceServiceDeps {
  config?: VoiceTokenConfig;
  store: VoiceStore;
  conversation: (
    userId: string,
    tenantId: string,
    conversationId: string,
  ) => Promise<Conversation | null>;
  generation: (conversationId: string) => Promise<Generation | null>;
  abort: (
    conversationId: string,
    generationCreatedAt: number,
    session: IConversationVoiceSession,
    actor: VoiceActor,
  ) => Promise<{ success: boolean; failureReason?: string }>;
  mint: (input: MintVoiceTokenInput) => Promise<MintedVoiceToken>;
  continuation?: (session: IConversationVoiceSession) => Promise<VoiceContinuation | undefined>;
  dispatch?: (
    actor: VoiceActor,
    session: IConversationVoiceSession,
  ) => Promise<VoiceGatewayDispatch>;
  state?: (actor: VoiceActor, session: IConversationVoiceSession) => Promise<VoiceGatewayReadiness>;
  id?: () => string;
  now?: () => number;
}

export interface VoiceSessionView {
  schemaVersion: 1;
  sessionId: string;
  conversationId: string;
  generationCreatedAt: number;
  status: ConversationVoiceStatus;
  revision: number;
  createdAt: number;
  updatedAt: number;
}

export interface VoiceSessionCreated extends VoiceSessionView {
  token: string;
  url: string;
  roomName: string;
}

export interface VoiceClaim {
  session: VoiceSessionView;
  actor: { subjectId: string; tenantId: string; scopes: string[] };
  intelligence: {
    citationPolicy: 'preserve';
    actionPolicy: 'proposal_only';
    continuation?: VoiceContinuation;
  };
  callbackPath: string;
}

export interface VoiceService {
  create: (actor: VoiceActor, target: VoiceTarget) => Promise<VoiceResult<VoiceSessionCreated>>;
  status: (
    actor: VoiceActor,
    target: VoiceTarget,
  ) => Promise<VoiceResult<VoiceSessionView & { readiness?: VoiceGatewayReadiness }>>;
  dispatch: (
    actor: VoiceActor,
    target: VoiceTarget,
  ) => Promise<
    VoiceResult<
      VoiceSessionView &
        Omit<VoiceGatewayDispatch, 'status' | 'sessionId'> & { dispatchStatus: 'accepted' }
    >
  >;
  stop: (
    actor: VoiceActor,
    target: VoiceTarget,
  ) => Promise<VoiceResult<VoiceSessionView & { generationStopped: boolean }>>;
  cancel: (actor: VoiceActor, target: VoiceTarget) => Promise<VoiceResult<VoiceSessionView>>;
  claim: (sessionId: string) => Promise<VoiceResult<VoiceClaim>>;
  callback: (
    sessionId: string,
    revision: number,
    event: 'ready',
  ) => Promise<VoiceResult<VoiceSessionView>>;
}

const ACTIVE: ConversationVoiceStatus[] = ['created', 'handing_off', 'active'];

const failure = (code: VoiceErrorCode, status: number, detail?: string) => ({
  ok: false as const,
  error: { code, status, ...(detail ? { detail } : {}) },
});

const providerFailure = (error: unknown) => {
  if (error instanceof VoiceGatewayRequestError && error.status >= 400 && error.status < 500) {
    return failure('VOICE_PROVIDER_REJECTED', error.status, error.upstreamDetail);
  }
  if (error instanceof Error) {
    return failure(
      'VOICE_PROVIDER_UNAVAILABLE',
      503,
      `${error.name}:${error.message}`.slice(0, 500),
    );
  }
  return failure('VOICE_PROVIDER_UNAVAILABLE', 503, 'Unknown voice provider exception');
};

const view = (session: IConversationVoiceSession): VoiceSessionView => ({
  schemaVersion: 1,
  sessionId: session.sessionId,
  conversationId: session.conversationId,
  generationCreatedAt: session.generationCreatedAt,
  status: session.status,
  revision: session.revision,
  createdAt: session.createdAt,
  updatedAt: session.updatedAt,
});

const validTarget = (target: VoiceTarget): boolean =>
  typeof target.conversationId === 'string' &&
  target.conversationId.length > 0 &&
  target.conversationId.length <= 128 &&
  target.conversationId !== 'new' &&
  Number.isSafeInteger(target.generationCreatedAt) &&
  target.generationCreatedAt >= 0;

export function createVoiceService(deps: VoiceServiceDeps): VoiceService {
  const now = deps.now ?? Date.now;
  const id = deps.id ?? randomUUID;

  const targetSession = async (
    actor: VoiceActor,
    target: VoiceTarget,
  ): Promise<VoiceResult<IConversationVoiceSession>> => {
    const session = await deps.store.read(actor.userId, actor.tenantId, target.conversationId);
    if (
      !session ||
      session.sessionId.length === 0 ||
      session.userId !== actor.userId ||
      session.actorId !== actor.actorId ||
      session.tenantId !== actor.tenantId ||
      session.generationCreatedAt !== target.generationCreatedAt
    ) {
      return failure('VOICE_SESSION_NOT_FOUND', 404);
    }
    return { ok: true, value: session };
  };

  const authorize = async (
    actor: VoiceActor,
    target: VoiceTarget,
  ): Promise<
    | { ok: true; conversation: Conversation; generation: Generation }
    | Extract<VoiceResult<never>, { ok: false }>
  > => {
    if (
      !actor.userId ||
      !actor.actorId ||
      !actor.tenantId ||
      !Array.isArray(actor.scopes) ||
      actor.scopes.length === 0 ||
      actor.scopes.length > 16 ||
      !actor.scopes.every(
        (scope) => typeof scope === 'string' && scope.length > 0 && scope.length <= 128,
      ) ||
      !actor.scopes.includes('inference:answer') ||
      !validTarget(target) ||
      !deps.config
    ) {
      return deps.config
        ? failure('VOICE_REQUEST_INVALID', 400)
        : failure('VOICE_NOT_CONFIGURED', 503);
    }
    const [conversation, generation] = await Promise.all([
      deps.conversation(actor.userId, actor.tenantId, target.conversationId),
      deps.generation(target.conversationId),
    ]);
    if (
      !conversation ||
      conversation.user !== actor.userId ||
      conversation.tenantId !== actor.tenantId ||
      conversation.conversationId !== target.conversationId
    ) {
      console.warn('OBARITO voice conversation ownership mismatch', {
        actorUser: actor.userId,
        actorTenant: actor.tenantId,
        conversationUser: conversation?.user,
        conversationTenant: conversation?.tenantId,
        targetConversationId: target.conversationId,
        conversationId: conversation?.conversationId,
      });
      return failure('VOICE_CONVERSATION_FORBIDDEN', 403);
    }
    if (
      generation &&
      (
        generation.userId !== actor.userId ||
        generation.tenantId !== actor.tenantId ||
        (generation.conversationId != null &&
          generation.conversationId !== target.conversationId)
      )
    ) {
      console.warn('OBARITO voice generation ownership mismatch', {
        actorUser: actor.userId,
        actorTenant: actor.tenantId,
        generationUser: generation?.userId,
        generationTenant: generation?.tenantId,
        generationConversationId: generation?.conversationId,
        targetConversationId: target.conversationId,
      });
      return failure('VOICE_CONVERSATION_FORBIDDEN', 403);
    }
    if (generation && generation.createdAt !== target.generationCreatedAt) {
      console.warn('OBARITO voice generation timestamp mismatch', {
        expected: target.generationCreatedAt,
        actual: generation.createdAt,
      });
      return failure('VOICE_GENERATION_REPLACED', 409);
    }
    if (
      generation &&
      !['running', 'requires_action', 'complete'].includes(generation.status)
    ) {
      console.warn('OBARITO voice generation status mismatch', {
        status: generation.status,
      });
      return failure('VOICE_GENERATION_NOT_ACTIVE', 409);
    }
    return { ok: true, conversation, generation };
  };

  const issueToken = async (
    actor: VoiceActor,
    session: Pick<
      IConversationVoiceSession,
      'userId' | 'actorId' | 'tenantId' | 'conversationId' | 'generationCreatedAt' | 'sessionId'
    >,
    options: Pick<VoiceTarget, 'locale' | 'captureConsent' | 'textFallbackConsent'>,
    continuation?: VoiceContinuation,
  ): Promise<VoiceResult<MintedVoiceToken>> => {
    if (!deps.config) return failure('VOICE_NOT_CONFIGURED', 503);
    try {
      const minted = await deps.mint({
        userId: actor.userId,
        actorId: actor.actorId,
        scopes: actor.scopes,
        tenantId: actor.tenantId,
        conversationId: session.conversationId,
        generationCreatedAt: session.generationCreatedAt,
        sessionId: session.sessionId,
        config: deps.config,
        locale: options.locale,
        captureConsent: options.captureConsent,
        textFallbackConsent: options.textFallbackConsent,
        continuation,
      });
      return { ok: true, value: minted };
    } catch (error) {
      return providerFailure(error);
    }
  };

  const tokenValue = (
    session: IConversationVoiceSession,
    minted: MintedVoiceToken,
  ): VoiceSessionCreated => ({
    ...view(session),
    token: minted.token,
    url: minted.url,
    roomName: minted.roomName,
  });

  const create = async (
    actor: VoiceActor,
    target: VoiceTarget,
  ): Promise<VoiceResult<VoiceSessionCreated>> => {
    if (
      target.captureConsent !== true ||
      (target.textFallbackConsent != null && typeof target.textFallbackConsent !== 'boolean') ||
      (target.locale != null &&
        (typeof target.locale !== 'string' ||
          !/^[A-Za-z]{2,3}(?:-[A-Za-z0-9]{2,8})*$/.test(target.locale)))
    ) {
      return failure('VOICE_REQUEST_INVALID', 400);
    }
    const authorized = await authorize(actor, target);
    if (!authorized.ok) return authorized;
    const current = await deps.store.read(actor.userId, actor.tenantId, target.conversationId);
    if (current?.generationCreatedAt === target.generationCreatedAt) {
      const continuation = await deps.continuation?.(current);
      const minted = await issueToken(actor, current, target, continuation);
      if (!minted.ok) return minted;
      if (
        (minted.value.sessionId != null && minted.value.sessionId !== current.sessionId) ||
        minted.value.roomName !== current.roomName
      ) {
        return failure('VOICE_SESSION_STALE', 409);
      }
      return { ok: true, value: tokenValue(current, minted.value) };
    }
    if (current && ACTIVE.includes(current.status)) {
      try {
        const stopped = await deps.abort(
          current.conversationId,
          current.generationCreatedAt,
          current,
          actor,
        );
        if (!stopped.success) return failure('VOICE_PROVIDER_UNAVAILABLE', 503);
      } catch (error) {
        return providerFailure(error);
      }
    }
    const timestamp = now();
    const sessionId = id();
    const pending: IConversationVoiceSession = {
      schemaVersion: 1,
      sessionId,
      userId: actor.userId,
      actorId: actor.actorId,
      actorScopes: [...actor.scopes],
      tenantId: actor.tenantId,
      conversationId: target.conversationId,
      generationCreatedAt: target.generationCreatedAt,
      roomName: '',
      status: 'created',
      revision: 0,
      createdAt: timestamp,
      updatedAt: timestamp,
    };
    const continuation = await deps.continuation?.(pending);
    const minted = await issueToken(actor, pending, target, continuation);
    if (!minted.ok) return minted;
    const authoritativeSessionId = minted.value.sessionId ?? sessionId;
    const session: IConversationVoiceSession = {
      ...pending,
      sessionId: authoritativeSessionId,
      roomName: minted.value.roomName,
    };
    const stored = await deps.store.create(
      actor.userId,
      actor.tenantId,
      target.conversationId,
      session,
    );
    if (!stored) return failure('VOICE_CONVERSATION_FORBIDDEN', 403);
    if (
      stored.value.generationCreatedAt !== target.generationCreatedAt ||
      stored.value.userId !== actor.userId ||
      stored.value.tenantId !== actor.tenantId
    ) {
      return failure('VOICE_SESSION_STALE', 409);
    }
    if (
      stored.value.sessionId !== authoritativeSessionId ||
      stored.value.roomName !== minted.value.roomName
    ) {
      return failure('VOICE_SESSION_STALE', 409);
    }
    return { ok: true, value: tokenValue(stored.value, minted.value) };
  };

  const status = async (
    actor: VoiceActor,
    target: VoiceTarget,
  ): Promise<VoiceResult<VoiceSessionView & { readiness?: VoiceGatewayReadiness }>> => {
    if (!validTarget(target)) return failure('VOICE_REQUEST_INVALID', 400);
    const found = await targetSession(actor, target);
    if (!found.ok) return found;
    if (!deps.state) return { ok: true, value: view(found.value) };
    try {
      const readiness = await deps.state(actor, found.value);
      if (readiness.room !== found.value.roomName) return failure('VOICE_SESSION_STALE', 409);
      return { ok: true, value: { ...view(found.value), readiness } };
    } catch (error) {
      return providerFailure(error);
    }
  };

  const dispatch = async (
    actor: VoiceActor,
    target: VoiceTarget,
  ): Promise<
    VoiceResult<
      VoiceSessionView &
        Omit<VoiceGatewayDispatch, 'status' | 'sessionId'> & { dispatchStatus: 'accepted' }
    >
  > => {
    if (!validTarget(target)) return failure('VOICE_REQUEST_INVALID', 400);
    const found = await targetSession(actor, target);
    if (!found.ok) return found;
    if (!ACTIVE.includes(found.value.status)) return failure('VOICE_SESSION_STALE', 409);
    if (!deps.dispatch) return failure('VOICE_NOT_CONFIGURED', 503);
    try {
      const dispatched = await deps.dispatch(actor, found.value);
      if (
        dispatched.sessionId !== found.value.sessionId ||
        dispatched.room !== found.value.roomName
      ) {
        return failure('VOICE_SESSION_STALE', 409);
      }
      return {
        ok: true,
        value: {
          ...view(found.value),
          dispatchStatus: dispatched.status,
          room: dispatched.room,
          workerIdentity: dispatched.workerIdentity,
          state: dispatched.state,
        },
      };
    } catch (error) {
      return providerFailure(error);
    }
  };

  const transition = async (
    actor: VoiceActor,
    target: VoiceTarget,
    from: ConversationVoiceStatus[],
    to: ConversationVoiceStatus,
  ): Promise<VoiceResult<IConversationVoiceSession>> => {
    for (let attempt = 0; attempt < 3; attempt++) {
      const found = await targetSession(actor, target);
      if (!found.ok) return found;
      const current = found.value;
      if (current.status === to) return { ok: true, value: current };
      if (!from.includes(current.status)) {
        return failure(
          current.status === 'active' ? 'VOICE_SESSION_ACTIVE' : 'VOICE_SESSION_STALE',
          409,
        );
      }
      const updated = await deps.store.transition({
        sessionId: current.sessionId,
        userId: actor.userId,
        tenantId: actor.tenantId,
        conversationId: target.conversationId,
        generationCreatedAt: target.generationCreatedAt,
        revision: current.revision,
        from,
        to,
        updatedAt: now(),
      });
      if (updated) return { ok: true, value: updated };
    }
    return failure('VOICE_SESSION_STALE', 409);
  };

  const stop = async (
    actor: VoiceActor,
    target: VoiceTarget,
  ): Promise<VoiceResult<VoiceSessionView & { generationStopped: boolean }>> => {
    const stopped = await transition(actor, target, ACTIVE, 'stopped');
    if (!stopped.ok) return stopped;
    try {
      const abort = await deps.abort(
        target.conversationId,
        target.generationCreatedAt,
        stopped.value,
        actor,
      );
      return {
        ok: true,
        value: { ...view(stopped.value), generationStopped: abort.success },
      };
    } catch {
      return failure('VOICE_PROVIDER_UNAVAILABLE', 503);
    }
  };

  const cancel = async (
    actor: VoiceActor,
    target: VoiceTarget,
  ): Promise<VoiceResult<VoiceSessionView>> => {
    const cancelled = await transition(actor, target, ['created', 'handing_off'], 'cancelled');
    return cancelled.ok ? { ok: true, value: view(cancelled.value) } : cancelled;
  };

  const claim = async (sessionId: string): Promise<VoiceResult<VoiceClaim>> => {
    const current = await deps.store.readById(sessionId);
    if (!current) return failure('VOICE_SESSION_NOT_FOUND', 404);
    const claimed = await deps.store.transition({
      sessionId,
      userId: current.userId,
      tenantId: current.tenantId,
      conversationId: current.conversationId,
      generationCreatedAt: current.generationCreatedAt,
      revision: current.revision,
      from: ['created'],
      to: 'handing_off',
      updatedAt: now(),
    });
    if (!claimed) return failure('VOICE_SESSION_STALE', 409);
    return {
      ok: true,
      value: {
        session: view(claimed),
        actor: {
          subjectId: claimed.actorId,
          tenantId: claimed.tenantId,
          scopes: claimed.actorScopes,
        },
        intelligence: {
          citationPolicy: 'preserve',
          actionPolicy: 'proposal_only',
          continuation: await deps.continuation?.(claimed),
        },
        callbackPath: `/api/obarito/v1/voice/sessions/${encodeURIComponent(
          claimed.sessionId,
        )}/callback`,
      },
    };
  };

  const callback = async (
    sessionId: string,
    revision: number,
    event: 'ready',
  ): Promise<VoiceResult<VoiceSessionView>> => {
    if (!Number.isSafeInteger(revision) || revision < 0 || event !== 'ready') {
      return failure('VOICE_REQUEST_INVALID', 400);
    }
    const current = await deps.store.readById(sessionId);
    if (!current) return failure('VOICE_SESSION_NOT_FOUND', 404);
    const active = await deps.store.transition({
      sessionId,
      userId: current.userId,
      tenantId: current.tenantId,
      conversationId: current.conversationId,
      generationCreatedAt: current.generationCreatedAt,
      revision,
      from: ['handing_off'],
      to: 'active',
      updatedAt: now(),
    });
    return active ? { ok: true, value: view(active) } : failure('VOICE_SESSION_STALE', 409);
  };

  return { create, status, dispatch, stop, cancel, claim, callback };
}
