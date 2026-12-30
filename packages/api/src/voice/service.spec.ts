import type { IConversationVoiceSession } from '@librechat/data-schemas';
import type { VoiceActor, VoiceStore } from './service';
import { VoiceGatewayRequestError } from './gateway';
import { createVoiceService } from './service';

const actor: VoiceActor = {
  userId: 'user-1',
  actorId: 'platform-actor-1',
  tenantId: 'tenant-1',
  scopes: ['inference:answer'],
};
const target = {
  conversationId: 'conversation-1',
  generationCreatedAt: 1000,
  captureConsent: true,
  textFallbackConsent: false,
};
const conversation = {
  user: actor.userId,
  tenantId: actor.tenantId,
  conversationId: target.conversationId,
  citations: [{ sourceId: 'source-1', revisionId: 'revision-1' }],
};
const generation = {
  ...target,
  createdAt: target.generationCreatedAt,
  userId: actor.userId,
  tenantId: actor.tenantId,
  status: 'running' as const,
};
const config = {
  url: 'wss://voice.example.test',
  apiKey: 'server-api-key',
  apiSecret: 'server-api-secret',
  workerSecret: 'server-worker-secret',
  agentName: 'voice-agent',
  tokenTtl: '5m',
};

function setup(
  generationOverride: typeof generation | null = generation,
  mintOverride?: () => Promise<{ token: string; url: string; roomName: string }>,
) {
  let stored: IConversationVoiceSession | null = null;
  const store: VoiceStore = {
    read: jest.fn(async (userId, tenantId, conversationId) =>
      stored?.userId === userId &&
      stored.tenantId === tenantId &&
      stored.conversationId === conversationId
        ? stored
        : null,
    ),
    readById: jest.fn(async (sessionId) => (stored?.sessionId === sessionId ? stored : null)),
    create: jest.fn(async (userId, tenantId, conversationId, value) => {
      if (stored?.generationCreatedAt === value.generationCreatedAt) {
        return { created: false, value: stored };
      }
      stored = value;
      return { created: true, value };
    }),
    transition: jest.fn(async (input) => {
      if (
        !stored ||
        stored.sessionId !== input.sessionId ||
        stored.userId !== input.userId ||
        stored.tenantId !== input.tenantId ||
        stored.conversationId !== input.conversationId ||
        stored.generationCreatedAt !== input.generationCreatedAt ||
        stored.revision !== input.revision ||
        !input.from.includes(stored.status)
      ) {
        return null;
      }
      stored = {
        ...stored,
        status: input.to,
        revision: stored.revision + 1,
        updatedAt: input.updatedAt,
      };
      return stored;
    }),
  };
  const abort = jest.fn(async () => ({ success: true }));
  const mint = jest.fn(
    mintOverride ??
      (async () => ({
        token: 'signed-room-token',
        url: config.url,
        roomName: 'lc-voice-room',
      })),
  );
  const service = createVoiceService({
    config,
    store,
    conversation: jest.fn(async (userId, tenantId, conversationId) =>
      userId === actor.userId &&
      tenantId === actor.tenantId &&
      conversationId === target.conversationId
        ? conversation
        : null,
    ),
    generation: jest.fn(async (conversationId) =>
      conversationId === target.conversationId ? generationOverride : null,
    ),
    abort,
    mint,
    id: () => 'voice-session-1',
    now: () => 2000,
  });
  return { abort, mint, service, store, stored: () => stored };
}

describe('voice session lifecycle', () => {
  it('denies another user and another tenant before persisting or minting', async () => {
    const { mint, service, store } = setup();
    const otherUser = await service.create({ ...actor, userId: 'user-2' }, target);
    const otherTenant = await service.create({ ...actor, tenantId: 'tenant-2' }, target);

    expect(otherUser).toEqual({
      ok: false,
      error: { code: 'VOICE_CONVERSATION_FORBIDDEN', status: 403 },
    });
    expect(otherTenant).toEqual(otherUser);
    expect(store.create).not.toHaveBeenCalled();
    expect(mint).not.toHaveBeenCalled();
  });

  it('mints an owned terminal conversation when the active job is already gone', async () => {
    const { mint, service, store } = setup(null);
    const created = await service.create(actor, target);

    expect(created).toMatchObject({
      ok: true,
      value: { sessionId: 'voice-session-1' },
    });
    expect(store.create).toHaveBeenCalledTimes(1);
    expect(mint).toHaveBeenCalledTimes(1);
  });

  it('allows a completed generation to mint a continuation session', async () => {
    const { mint, service, store } = setup({
      ...generation,
      status: 'complete',
    });
    const created = await service.create(actor, target);

    expect(created.ok).toBe(true);
    expect(store.create).toHaveBeenCalledTimes(1);
    expect(mint).toHaveBeenCalledTimes(1);
  });

  it('returns a bounded provider detail for unknown mint failures', async () => {
    const { service } = setup(generation, async () => {
      throw new Error('livekit mint connection refused');
    });
    const created = await service.create(actor, target);

    expect(created).toEqual({
      ok: false,
      error: {
        code: 'VOICE_PROVIDER_UNAVAILABLE',
        status: 503,
        detail: 'Error:livekit mint connection refused',
      },
    });
  });

  it('makes duplicate create idempotent for one generation', async () => {
    const { mint, service, store } = setup();
    const first = await service.create(actor, target);
    const second = await service.create(actor, target);

    expect(first).toMatchObject({ ok: true, value: { sessionId: 'voice-session-1' } });
    expect(second).toMatchObject({ ok: true, value: { sessionId: 'voice-session-1' } });
    expect(store.create).toHaveBeenCalledTimes(1);
    expect(mint).toHaveBeenCalledTimes(2);
  });

  it('fences a callback after stop wins during handoff', async () => {
    const { abort, service } = setup();
    const created = await service.create(actor, target);
    expect(created.ok).toBe(true);
    if (!created.ok) return;
    const claimed = await service.claim(created.value.sessionId);
    expect(claimed.ok).toBe(true);
    if (!claimed.ok) return;

    const stopped = await service.stop(actor, target);
    const stale = await service.callback(
      created.value.sessionId,
      claimed.value.session.revision,
      'ready',
    );

    expect(stopped).toMatchObject({
      ok: true,
      value: { status: 'stopped', generationStopped: true },
    });
    expect(abort).toHaveBeenCalledWith(
      target.conversationId,
      target.generationCreatedAt,
      expect.objectContaining({ sessionId: created.value.sessionId, status: 'stopped' }),
      actor,
    );
    expect(stale).toEqual({
      ok: false,
      error: { code: 'VOICE_SESSION_STALE', status: 409 },
    });
  });

  it('cancels a claimed session before the worker becomes active', async () => {
    const { abort, service } = setup();
    const created = await service.create(actor, target);
    expect(created.ok).toBe(true);
    if (!created.ok) return;
    expect((await service.claim(created.value.sessionId)).ok).toBe(true);

    const cancelled = await service.cancel(actor, target);

    expect(cancelled).toMatchObject({
      ok: true,
      value: { status: 'cancelled', revision: 2 },
    });
    expect(abort).not.toHaveBeenCalled();
  });

  it('preserves citations and keeps actions proposal-only without returning server secrets', async () => {
    const { service } = setup();
    const citations = structuredClone(conversation.citations);
    const created = await service.create(
      {
        ...actor,
        providerSecret: 'forged-provider-secret',
        action: { type: 'delete-user' },
      } as VoiceActor,
      {
        ...target,
        citations,
        apiSecret: config.apiSecret,
      } as typeof target,
    );
    expect(created.ok).toBe(true);
    if (!created.ok) return;
    const claimed = await service.claim(created.value.sessionId);

    expect(conversation.citations).toEqual(citations);
    expect(claimed).toMatchObject({
      ok: true,
      value: {
        actor: {
          subjectId: actor.actorId,
          tenantId: actor.tenantId,
          scopes: ['inference:answer'],
        },
        intelligence: { citationPolicy: 'preserve', actionPolicy: 'proposal_only' },
      },
    });
    expect(JSON.stringify(claimed)).not.toContain(config.apiSecret);
    expect(JSON.stringify(claimed)).not.toContain(config.workerSecret);
    expect(JSON.stringify(claimed)).not.toContain('delete-user');
  });

  it('propagates a provider validation rejection instead of hiding it as unavailable', async () => {
    const { mint, service } = setup();
    mint.mockRejectedValueOnce(
      new VoiceGatewayRequestError(
        422,
        'INVALID_REQUEST',
        "request.continuation.actor contains unsupported field 'scopes'",
      ),
    );

    await expect(service.create(actor, target)).resolves.toEqual({
      ok: false,
      error: {
        code: 'VOICE_PROVIDER_REJECTED',
        status: 422,
        detail: "request.continuation.actor contains unsupported field 'scopes'",
      },
    });
  });
});
