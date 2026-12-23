import { createHash } from 'node:crypto';
import { AccessToken, RoomAgentDispatch, RoomConfiguration } from 'livekit-server-sdk';
import type { TLiveKitConfig } from 'librechat-data-provider';

const ROOM_PREFIX = 'lc_';
const ROOM_HASH_LENGTH = 32;
const DEFAULT_TOKEN_TTL = '5m';
const DEFAULT_AGENT_NAME = 'librechat-voice';

export interface LiveKitCredentials {
  url: string;
  apiKey: string;
  apiSecret: string;
}

export interface MintRoomTokenParams {
  userId: string;
  conversationId: string;
  sessionId: string;
  config: TLiveKitConfig;
}

export interface MintedRoomToken {
  token: string;
  url: string;
  roomName: string;
  identity: string;
}

export function deriveRoomName(userId: string, conversationId: string): string {
  const digest = createHash('sha256').update(`${userId}:${conversationId}`).digest('hex');
  return `${ROOM_PREFIX}${digest.slice(0, ROOM_HASH_LENGTH)}`;
}

export function getLiveKitCredentials(): LiveKitCredentials | null {
  const url = process.env.LIVEKIT_URL;
  const apiKey = process.env.LIVEKIT_API_KEY;
  const apiSecret = process.env.LIVEKIT_API_SECRET;
  return url && apiKey && apiSecret ? { url, apiKey, apiSecret } : null;
}

export const isLiveKitEnabled = (config?: TLiveKitConfig): boolean =>
  config?.enabled === true && getLiveKitCredentials() != null;

export async function mintRoomToken({
  userId,
  conversationId,
  sessionId,
  config,
}: MintRoomTokenParams): Promise<MintedRoomToken> {
  const credentials = getLiveKitCredentials();
  if (!credentials) {
    throw new Error('LiveKit credentials are unavailable');
  }
  const roomName = deriveRoomName(userId, conversationId);
  const token = new AccessToken(credentials.apiKey, credentials.apiSecret, {
    identity: userId,
    ttl: config.tokenTtl ?? DEFAULT_TOKEN_TTL,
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
        agentName: config.agentName ?? DEFAULT_AGENT_NAME,
        metadata: JSON.stringify({ sessionId }),
      }),
    ],
  });
  return {
    token: await token.toJwt(),
    url: credentials.url,
    roomName,
    identity: userId,
  };
}
