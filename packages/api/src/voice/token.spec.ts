import { deriveVoiceRoom, mintVoiceToken } from './token';

describe('voice participant token', () => {
  const input = {
    userId: 'user-1',
    actorId: 'actor-1',
    tenantId: 'tenant-1',
    conversationId: 'conversation-1',
    generationCreatedAt: 1000,
    sessionId: 'session-1',
    config: {
      url: 'wss://voice.example.test',
      apiKey: 'api-key',
      apiSecret: 'api-secret',
      agentName: 'unused-agent',
      tokenTtl: '5m',
    },
  };

  it('binds the room to the full actor, tenant, generation and session identity', () => {
    expect(deriveVoiceRoom(input)).toMatch(/^lc-voice-[a-f0-9]{32}$/);
    expect(deriveVoiceRoom({ ...input, sessionId: 'session-2' })).not.toBe(deriveVoiceRoom(input));
    expect(deriveVoiceRoom({ ...input, tenantId: 'tenant-2' })).not.toBe(deriveVoiceRoom(input));
    expect(deriveVoiceRoom({ ...input, actorId: 'actor-2' })).not.toBe(deriveVoiceRoom(input));
  });

  it('does not dispatch a worker or grant data publishing to the participant', async () => {
    const minted = await mintVoiceToken(input);
    const payload = JSON.parse(
      Buffer.from(minted.token.split('.')[1], 'base64url').toString('utf8'),
    );

    expect(minted.roomName).toBe(deriveVoiceRoom(input));
    expect(payload.video).toMatchObject({
      room: minted.roomName,
      roomJoin: true,
      canPublish: true,
      canSubscribe: true,
      canPublishData: false,
    });
    expect(payload.roomConfig).toBeUndefined();
  });
});
