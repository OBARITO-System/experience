import { createHash } from 'node:crypto';
import { AccessToken, RoomAgentDispatch, RoomConfiguration } from 'livekit-server-sdk';

const ROOM_PREFIX = 'lc-voice-';

export interface VoiceTokenConfig {
  url: string;
  apiKey: string;
  apiSecret: string;
  agentName: string;
  tokenTtl: string;
}

export interface MintVoiceTokenInput {
  userId: string;
  actorId: string;
  tenantId: string;
  conversationId: string;
  generationCreatedAt: number;
  sessionId: string;
  config: VoiceTokenConfig;
}

export interface MintedVoiceToken {
  token: string;
  url: string;
  roomName: string;
}

export function deriveVoiceRoom(input: Omit<MintVoiceTokenInput, 'config'>): string {
  const identity = [
    input.tenantId,
    input.userId,
    input.actorId,
    input.conversationId,
    input.generationCreatedAt,
  ].join('\0');
  return `${ROOM_PREFIX}${createHash('sha256').update(identity).digest('hex').slice(0, 32)}`;
}

export async function mintVoiceToken(input: MintVoiceTokenInput): Promise<MintedVoiceToken> {
  const roomName = deriveVoiceRoom(input);
  const token = new AccessToken(input.config.apiKey, input.config.apiSecret, {
    identity: input.actorId,
    ttl: input.config.tokenTtl,
  });
  token.addGrant({
    room: roomName,
    roomJoin: true,
    canPublish: true,
    canSubscribe: true,
    canPublishData: true,
    canUpdateOwnMetadata: false,
  });
  token.roomConfig = new RoomConfiguration({
    agents: [
      new RoomAgentDispatch({
        agentName: input.config.agentName,
        metadata: JSON.stringify({ sessionId: input.sessionId }),
      }),
    ],
  });
  return {
    token: await token.toJwt(),
    url: input.config.url,
    roomName,
  };
}
