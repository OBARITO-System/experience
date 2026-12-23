import type { TLiveKitConfig } from 'librechat-data-provider';

export type VoiceSessionStatus = 'starting' | 'active' | 'stopping' | 'stopped' | 'failed';

export interface VoiceSessionRecord {
  sessionId: string;
  userId: string;
  tenantId?: string;
  conversationId: string;
  generationCreatedAt?: number;
  roomName: string;
  endpoint: string;
  agentId?: string;
  model?: string;
  voice?: string;
  status: VoiceSessionStatus;
  revision: number;
  claimedAt?: number;
  createdAt: number;
  updatedAt: number;
  expiresAt: number;
  maxSessionDuration: number;
  stt?: TLiveKitConfig['stt'];
  tts?: TLiveKitConfig['tts'];
  turnDetection?: TLiveKitConfig['turnDetection'];
}

export type VoiceSessionView = Pick<
  VoiceSessionRecord,
  | 'sessionId'
  | 'conversationId'
  | 'generationCreatedAt'
  | 'roomName'
  | 'status'
  | 'createdAt'
  | 'updatedAt'
> & {
  generationState?: 'absent' | 'aborted' | 'already_settled' | 'replaced';
};

export type VoiceSessionErrorCode =
  | 'VOICE_SESSION_FORBIDDEN'
  | 'VOICE_SESSION_NOT_FOUND'
  | 'VOICE_SESSION_CONFLICT'
  | 'VOICE_SESSION_STOP_IN_PROGRESS'
  | 'VOICE_SESSION_STALE_CALLBACK'
  | 'VOICE_SESSION_NOT_ACTIVE'
  | 'VOICE_SESSION_CREATE_IN_PROGRESS'
  | 'VOICE_SESSION_UNAVAILABLE';

export class VoiceSessionError extends Error {
  constructor(
    readonly code: VoiceSessionErrorCode,
    readonly status: 403 | 404 | 409 | 503,
    message: string,
  ) {
    super(message);
    this.name = 'VoiceSessionError';
  }
}

export function voiceSessionView(record: VoiceSessionRecord): VoiceSessionView {
  return {
    sessionId: record.sessionId,
    conversationId: record.conversationId,
    ...(record.generationCreatedAt != null && {
      generationCreatedAt: record.generationCreatedAt,
    }),
    roomName: record.roomName,
    status: record.status,
    createdAt: record.createdAt,
    updatedAt: record.updatedAt,
  };
}
