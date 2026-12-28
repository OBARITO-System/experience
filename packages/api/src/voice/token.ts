import { createHash } from 'node:crypto';
import { AccessToken } from 'livekit-server-sdk';
import type { VoiceContinuation } from './continuation';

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
  scopes?: string[];
  tenantId: string;
  conversationId: string;
  generationCreatedAt: number;
  sessionId: string;
  config: VoiceTokenConfig;
  locale?: string;
  captureConsent?: boolean;
  textFallbackConsent?: boolean;
  continuation?: VoiceContinuation;
}

export interface MintedVoiceToken {
  sessionId?: string;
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
    input.sessionId,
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
    canPublishData: false,
    canUpdateOwnMetadata: false,
  });
  return {
    token: await token.toJwt(),
    url: input.config.url,
    roomName,
  };
}
