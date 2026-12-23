import type { GenerationJob } from '~/types/stream';
import type { VoiceSessionStore } from './session';
import type { VoiceSessionRecord } from './types';
import { createVoiceSessionService } from './service';
import { createDistributedLock } from '~/cache/lock';

const USER = { userId: 'user-1', tenantId: 'tenant-1' };
const CONVERSATION = '11111111-1111-4111-8111-111111111111';
const SESSION = '22222222-2222-4222-8222-222222222222';

function store() {
  const records = new Map<string, VoiceSessionRecord>();
  const bindings = new Map<
    string,
    Pick<VoiceSessionRecord, 'sessionId' | 'userId' | 'tenantId' | 'conversationId'>
  >();
  const value: VoiceSessionStore = {
    async get(sessionId) {
      return records.get(sessionId) ?? null;
    },
    async set(record) {
      records.set(record.sessionId, record);
    },
    async getBinding(key) {
      return bindings.get(key) ?? null;
    },
    async setBinding(key, binding) {
      bindings.set(key, binding);
    },
  };
  return { value, records, bindings };
}

function job(
  createdAt: number,
  conversationId = CONVERSATION,
  userId = USER.userId,
  tenantId = USER.tenantId,
): GenerationJob {
  return {
    streamId: conversationId,
    conversationId,
    createdAt,
    status: 'running',
    metadata: { userId, tenantId },
  } as unknown as GenerationJob;
}

function setup(currentJob: GenerationJob | null = job(100)) {
  const persisted = store();
  let active = currentJob;
  const stop = jest.fn(
    async () =>
      ({
        ok: true,
        value: { streamId: active?.streamId ?? CONVERSATION, persistenceFailed: false },
      }) as const,
  );
  const mintToken = jest.fn(async ({ roomName, sessionId }) => ({
    token: `room-token:${sessionId}`,
    url: 'wss://livekit.example',
    roomName,
    identity: USER.userId,
  }));
  const getConvoOwnership = jest.fn(async () => ({ tenantId: USER.tenantId }));
  const ids = [SESSION, CONVERSATION];
  const service = createVoiceSessionService({
    store: persisted.value,
    lock: createDistributedLock(),
    jobs: { getJob: async () => active },
    getConvoOwnership,
    stop,
    mintToken,
    isConfigured: () => true,
    now: () => 1_000,
    uuid: () => ids.shift() ?? randomUuid(),
  });
  return {
    service,
    stop,
    mintToken,
    records: persisted.records,
    getConvoOwnership,
    setJob(value: GenerationJob | null) {
      active = value;
    },
  };
}

function randomUuid(): string {
  return `33333333-3333-4333-8333-${Math.random().toString(16).slice(2, 14).padEnd(12, '0')}`;
}

describe('voice session lifecycle', () => {
  beforeAll(() => {
    process.env.JWT_SECRET = 'voice-test-secret-with-enough-length';
  });

  it('denies cross-user and cross-tenant status reads', async () => {
    const { service } = setup();
    const created = await service.create({
      principal: USER,
      idempotencyKey: 'create-1',
      conversationId: CONVERSATION,
      config: { enabled: true },
    });

    await expect(service.status(created.sessionId, { userId: 'other' })).rejects.toMatchObject({
      code: 'VOICE_SESSION_FORBIDDEN',
      status: 403,
    });
    await expect(
      service.status(created.sessionId, { userId: USER.userId, tenantId: 'other-tenant' }),
    ).rejects.toMatchObject({
      code: 'VOICE_SESSION_FORBIDDEN',
      status: 403,
    });
  });

  it('denies cross-user and cross-tenant stop requests without aborting', async () => {
    const { service, stop } = setup();
    const created = await service.create({
      principal: USER,
      idempotencyKey: 'stop-owner',
      conversationId: CONVERSATION,
      config: { enabled: true },
    });

    await expect(service.stop(created.sessionId, { userId: 'other' })).rejects.toMatchObject({
      code: 'VOICE_SESSION_FORBIDDEN',
      status: 403,
    });
    await expect(
      service.stop(created.sessionId, { userId: USER.userId, tenantId: 'other-tenant' }),
    ).rejects.toMatchObject({
      code: 'VOICE_SESSION_FORBIDDEN',
      status: 403,
    });
    expect(stop).not.toHaveBeenCalled();
  });

  it('denies a conversation owned by another tenant', async () => {
    const persisted = store();
    const service = createVoiceSessionService({
      store: persisted.value,
      lock: createDistributedLock(),
      jobs: { getJob: async () => null },
      getConvoOwnership: async () => ({ tenantId: 'other-tenant' }),
      stop: jest.fn(),
      isConfigured: () => true,
      now: () => 1_000,
    });

    await expect(
      service.create({
        principal: USER,
        idempotencyKey: 'tenant-owner',
        conversationId: CONVERSATION,
        config: { enabled: true },
      }),
    ).rejects.toMatchObject({
      code: 'VOICE_SESSION_FORBIDDEN',
      status: 403,
    });
    expect(persisted.records.size).toBe(0);
  });

  it('reuses one session for duplicate create idempotency keys', async () => {
    const { service, mintToken, records } = setup();
    const input = {
      principal: USER,
      idempotencyKey: 'same-request',
      conversationId: CONVERSATION,
      config: { enabled: true },
    };

    const first = await service.create(input);
    const second = await service.create(input);

    expect(second.sessionId).toBe(first.sessionId);
    expect(second.conversationId).toBe(first.conversationId);
    expect(second.generationCreatedAt).toBe(100);
    expect(records.size).toBe(1);
    expect(mintToken).toHaveBeenCalledTimes(2);
  });

  it('does not abort a replacement generation when stop races handoff', async () => {
    const fixture = setup(job(100));
    const created = await fixture.service.create({
      principal: USER,
      idempotencyKey: 'handoff',
      conversationId: CONVERSATION,
      config: { enabled: true },
    });
    fixture.setJob(job(101));

    const stopped = await fixture.service.stop(created.sessionId, USER);

    expect(stopped.status).toBe('stopped');
    expect(stopped.generationState).toBe('replaced');
    expect(fixture.stop).not.toHaveBeenCalled();
  });

  it('binds only the server-observed generation epoch', async () => {
    const fixture = setup(job(100));
    const created = await fixture.service.create({
      principal: USER,
      idempotencyKey: 'generation-epoch',
      conversationId: CONVERSATION,
      config: { enabled: true },
    });
    const claimed = await fixture.service.claim(created.sessionId);

    await expect(
      fixture.service.bindGeneration(created.sessionId, claimed.callbackToken, 99),
    ).rejects.toMatchObject({
      code: 'VOICE_SESSION_STALE_CALLBACK',
      status: 409,
    });
    await expect(fixture.service.status(created.sessionId, USER)).resolves.toMatchObject({
      status: 'starting',
      generationCreatedAt: 100,
    });
  });

  it('fences a claimed worker callback after cancellation', async () => {
    const fixture = setup(null);
    const created = await fixture.service.create({
      principal: USER,
      idempotencyKey: 'cancelled-callback',
      config: { enabled: true },
    });
    const claimed = await fixture.service.claim(created.sessionId);
    await fixture.service.stop(created.sessionId, USER);
    fixture.setJob(job(500, created.conversationId));

    await expect(
      fixture.service.bindGeneration(created.sessionId, claimed.callbackToken, 500),
    ).rejects.toMatchObject({
      code: 'VOICE_SESSION_STALE_CALLBACK',
      status: 409,
    });
  });

  it('does not project room, worker, or callback credentials through status', async () => {
    const { service } = setup();
    const created = await service.create({
      principal: USER,
      idempotencyKey: 'projection',
      conversationId: CONVERSATION,
      config: {
        enabled: true,
        stt: { provider: 'openai', model: 'whisper-1' },
        tts: { provider: 'openai', model: 'gpt-4o-mini-tts' },
      },
    });
    const view = await service.status(created.sessionId, USER);
    const serialized = JSON.stringify(view);

    expect(serialized).not.toMatch(/token|secret|apiKey|worker/i);
    expect(serialized).not.toContain(created.token);
    expect(view).toEqual(
      expect.objectContaining({
        sessionId: created.sessionId,
        conversationId: CONVERSATION,
        generationCreatedAt: 100,
        status: 'starting',
      }),
    );
  });
});
