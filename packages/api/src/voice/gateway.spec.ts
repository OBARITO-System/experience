import { createVoiceGateway } from './gateway';

const actor = {
  userId: 'user-1',
  actorId: 'actor-1',
  tenantId: 'tenant-1',
  scopes: ['inference:answer'],
};

const response = (body: unknown) =>
  new Response(JSON.stringify(body), {
    status: 200,
    headers: { 'content-type': 'application/json' },
  });

const participantToken = [
  Buffer.from(JSON.stringify({ alg: 'none', typ: 'JWT' })).toString('base64url'),
  Buffer.from(
    JSON.stringify({
      sub: actor.actorId,
      video: {
        room: 'voice-room-1',
        roomJoin: true,
        canPublish: true,
        canSubscribe: true,
        canPublishData: false,
        canPublishSources: ['microphone'],
        roomAdmin: false,
        roomRecord: false,
      },
    }),
  ).toString('base64url'),
  'signature',
].join('.');

describe('voice gateway', () => {
  it('creates an actor-bound session with private-safe continuation', async () => {
    const fetcher = jest.fn(async () =>
      response({
        sessionId: 'session-1',
        room: 'voice-room-1',
        serverUrl: 'wss://voice.example.test',
        token: participantToken,
        status: 'created',
      }),
    ) as unknown as typeof fetch;
    const gateway = createVoiceGateway(
      { origin: 'https://intelligence.test', timeoutMs: 5000, ttlSeconds: 300 },
      fetcher,
    );
    const continuation = {
      schemaVersion: 1 as const,
      conversationId: 'conversation-1',
      turnId: 'turn-1',
      turnSequence: 1,
      actor: { subjectId: actor.actorId, tenantId: actor.tenantId, scopes: actor.scopes },
      completedTurns: [],
    };

    await expect(
      gateway.create(
        actor,
        { conversationId: 'conversation-1', generationCreatedAt: 1234 },
        {
          locale: 'en',
          captureConsent: true,
          textFallbackConsent: false,
          continuation,
        },
      ),
    ).resolves.toEqual({
      sessionId: 'session-1',
      room: 'voice-room-1',
      serverUrl: 'wss://voice.example.test',
      token: participantToken,
      status: 'created',
    });

    expect(fetcher).toHaveBeenCalledWith(
      'https://intelligence.test/v1/voice/sessions',
      expect.objectContaining({
        method: 'POST',
        body: JSON.stringify({
          schemaVersion: '1.1.0',
          actor: { subjectId: 'actor-1', tenantId: 'tenant-1', scopes: ['inference:answer'] },
          conversationId: 'conversation-1',
          generationId: '1234',
          locale: 'en',
          captureConsent: true,
          ttlSeconds: 300,
          textFallbackConsent: false,
          continuation,
        }),
      }),
    );
  });

  it('dispatches explicitly and whitelists readiness fields', async () => {
    const fetcher = jest
      .fn()
      .mockResolvedValueOnce(
        response({
          status: 'accepted',
          sessionId: 'session-1',
          room: 'voice-room-1',
          workerIdentity: 'worker-1',
          state: 'dispatching',
        }),
      )
      .mockResolvedValueOnce(
        response({
          status: 'active',
          room: 'voice-room-1',
          workerIdentity: 'worker-1',
          dispatchAccepted: true,
          roomJoined: true,
          sttReady: true,
          ttsReady: true,
          modelReady: true,
          heartbeatFresh: true,
          heartbeatAt: 1000,
          internalUrl: 'ws://livekit:7880',
          token: 'must-not-leak',
        }),
      ) as unknown as typeof fetch;
    const gateway = createVoiceGateway(
      { origin: 'https://intelligence.test', timeoutMs: 5000, ttlSeconds: 300 },
      fetcher,
    );

    await expect(gateway.dispatch(actor, 'session-1')).resolves.toMatchObject({
      status: 'accepted',
      room: 'voice-room-1',
    });
    const state = await gateway.state(actor, 'session-1');

    expect(state).toEqual({
      status: 'active',
      room: 'voice-room-1',
      workerIdentity: 'worker-1',
      dispatchAccepted: true,
      roomJoined: true,
      sttReady: true,
      ttsReady: true,
      modelReady: true,
      heartbeatFresh: true,
      heartbeatAt: 1000,
    });
    expect(JSON.stringify(state)).not.toMatch(/livekit|must-not-leak/);
  });

  it('rejects a participant token pinned to another room', async () => {
    const token = participantToken.replace(
      participantToken.split('.')[1],
      Buffer.from(
        JSON.stringify({
          sub: actor.actorId,
          video: {
            room: 'other-room',
            roomJoin: true,
            canPublish: true,
            canSubscribe: true,
            canPublishData: false,
            canPublishSources: ['microphone'],
          },
        }),
      ).toString('base64url'),
    );
    const gateway = createVoiceGateway(
      { origin: 'https://intelligence.test', timeoutMs: 5000, ttlSeconds: 300 },
      jest.fn(async () =>
        response({
          sessionId: 'session-1',
          room: 'voice-room-1',
          serverUrl: 'wss://voice.example.test',
          token,
        }),
      ) as unknown as typeof fetch,
    );

    await expect(
      gateway.create(
        actor,
        { conversationId: 'conversation-1', generationCreatedAt: 1234 },
        { captureConsent: true, textFallbackConsent: true },
      ),
    ).rejects.toThrow('invalid participant grant');
  });
});
