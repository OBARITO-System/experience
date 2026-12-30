import { createHash } from 'node:crypto';
import { createVoiceGateway, VoiceGatewayRequestError } from './gateway';

const actor = {
  userId: 'user-1',
  actorId: 'actor-1',
  tenantId: 'tenant-1',
  scopes: ['inference:answer'],
};
const participantIdentity = `voice-${createHash('sha256')
  .update(`${actor.tenantId}:${actor.actorId}`)
  .digest('hex')
  .slice(0, 32)}`;

const response = (body: unknown) =>
  new Response(JSON.stringify(body), {
    status: 200,
    headers: { 'content-type': 'application/json' },
  });

const participantToken = [
  Buffer.from(JSON.stringify({ alg: 'none', typ: 'JWT' })).toString('base64url'),
  Buffer.from(
    JSON.stringify({
      sub: participantIdentity,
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
          actor: {
            subjectId: 'actor-1',
            tenantId: 'tenant-1',
            scopes: ['inference:answer', 'voice:session'],
          },
          conversationId: 'conversation-1',
          generationId: '1234',
          locale: 'en',
          captureConsent: true,
          ttlSeconds: 300,
          textFallbackConsent: false,
          continuation: {
            ...continuation,
            schemaVersion: '1.0.0',
            actor: {
              subjectId: continuation.actor.subjectId,
              tenantId: continuation.actor.tenantId,
            },
          },
        }),
      }),
    );
  });

  it('preserves the upstream 422 status and stable code', async () => {
    const gateway = createVoiceGateway(
      { origin: 'https://intelligence.test', timeoutMs: 5000, ttlSeconds: 300 },
      jest.fn(
        async () =>
          new Response(
            JSON.stringify({
              code: 'VOICE_REQUEST_INVALID',
              detail: "request.continuation.actor contains unsupported field 'scopes'",
            }),
            { status: 422, headers: { 'content-type': 'application/json' } },
          ),
      ) as unknown as typeof fetch,
    );

    await expect(
      gateway.create(
        actor,
        { conversationId: 'conversation-1', generationCreatedAt: 1234 },
        { captureConsent: true, textFallbackConsent: true },
      ),
    ).rejects.toMatchObject({
      name: VoiceGatewayRequestError.name,
      status: 422,
      upstreamCode: 'VOICE_REQUEST_INVALID',
      upstreamDetail: "request.continuation.actor contains unsupported field 'scopes'",
    });
  });

  it('rejects a lifecycle 403 from the owner boundary', async () => {
    const gateway = createVoiceGateway(
      { origin: 'https://intelligence.test', timeoutMs: 5000, ttlSeconds: 300 },
      jest.fn(
        async () =>
          new Response(
            JSON.stringify({ code: 'VOICE_FORBIDDEN', detail: 'actor does not own session' }),
            { status: 403, headers: { 'content-type': 'application/json' } },
          ),
      ) as unknown as typeof fetch,
    );

    await expect(gateway.state(actor, 'session-1')).rejects.toMatchObject({
      name: VoiceGatewayRequestError.name,
      status: 403,
      upstreamCode: 'VOICE_FORBIDDEN',
      upstreamDetail: 'actor does not own session',
    });
  });

  it.each([
    ['guest without consent', actor, false, ['inference:answer']],
    ['guest with consent', actor, true, ['inference:answer', 'voice:session']],
    [
      'authenticated with consent',
      { ...actor, scopes: ['inference:answer', 'knowledge:contribute'] },
      true,
      ['inference:answer', 'knowledge:contribute', 'voice:session'],
    ],
    [
      'unentitled actor',
      { ...actor, scopes: ['knowledge:contribute'] },
      true,
      ['knowledge:contribute'],
    ],
  ])(
    'scopes %s from entitlement and consent only',
    async (_label, input, captureConsent, scopes) => {
      const mock = jest.fn(async (_url: URL | RequestInfo, _init?: RequestInit) =>
        response({
          sessionId: 'session-1',
          room: 'voice-room-1',
          serverUrl: 'wss://voice.example.test',
          token: participantToken,
        }),
      );
      const fetcher = mock as unknown as typeof fetch;
      const gateway = createVoiceGateway(
        { origin: 'https://intelligence.test', timeoutMs: 5000, ttlSeconds: 300 },
        fetcher,
      );

      await gateway.create(
        input,
        { conversationId: 'conversation-1', generationCreatedAt: 1234 },
        {
          captureConsent,
          textFallbackConsent: true,
          continuation: {
            schemaVersion: 1,
            conversationId: 'conversation-1',
            turnId: 'turn-1',
            turnSequence: 1,
            actor: {
              subjectId: input.actorId,
              tenantId: input.tenantId,
              scopes: input.scopes,
            },
            completedTurns: [],
          },
        },
      );
      const body = JSON.parse(mock.mock.calls[0][1]?.body as string);
      expect(body.actor.scopes).toEqual(scopes);
      expect(body.continuation.schemaVersion).toBe('1.0.0');
      expect(body.continuation.actor).toEqual({
        subjectId: input.actorId,
        tenantId: input.tenantId,
      });
      expect(body.continuation.actor).not.toHaveProperty('scopes');
    },
  );

  it('dispatches explicitly and whitelists readiness fields', async () => {
    const mock = jest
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
      )
      .mockResolvedValueOnce(response({ stopped: true }));
    const fetcher = mock as unknown as typeof fetch;
    const gateway = createVoiceGateway(
      { origin: 'https://intelligence.test', timeoutMs: 5000, ttlSeconds: 300 },
      fetcher,
    );

    await expect(gateway.dispatch(actor, 'session-1')).resolves.toMatchObject({
      status: 'accepted',
      room: 'voice-room-1',
    });
    const state = await gateway.state(actor, 'session-1');
    await gateway.stop(actor, 'session-1');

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
    expect(mock).toHaveBeenCalledTimes(3);
    for (const [, options] of mock.mock.calls) {
      expect(JSON.parse(options.body)).toEqual({
        actor: {
          subjectId: actor.actorId,
          tenantId: actor.tenantId,
          scopes: ['inference:answer', 'voice:session'],
        },
      });
    }
  });

  it('accepts the voice-control publish-data grant', async () => {
    const token = participantToken.replace(
      participantToken.split('.')[1],
      Buffer.from(
        JSON.stringify({
          sub: participantIdentity,
          video: {
            room: 'voice-room-1',
            roomJoin: true,
            canPublish: true,
            canSubscribe: true,
            canPublishData: true,
            canPublishSources: ['microphone'],
            roomAdmin: false,
            roomRecord: false,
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
    ).resolves.toMatchObject({
      sessionId: 'session-1',
      token,
      room: 'voice-room-1',
    });
  });

  it('rejects a participant token pinned to another room', async () => {
    const token = participantToken.replace(
      participantToken.split('.')[1],
      Buffer.from(
        JSON.stringify({
          sub: participantIdentity,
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

  it('rejects a participant token with the wrong opaque identity', async () => {
    const token = participantToken.replace(
      participantToken.split('.')[1],
      Buffer.from(
        JSON.stringify({
          sub: 'voice-arbitrary',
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
