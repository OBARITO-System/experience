import { createHash } from 'node:crypto';
import { CacheKeys, Time } from 'librechat-data-provider';
import type { Keyv } from 'keyv';
import type { VoiceSessionRecord } from './types';
import { standardCache } from '~/cache';

type Binding = Pick<VoiceSessionRecord, 'sessionId' | 'userId' | 'tenantId' | 'conversationId'>;

export interface VoiceSessionStore {
  get(sessionId: string): Promise<VoiceSessionRecord | null>;
  set(record: VoiceSessionRecord): Promise<void>;
  getBinding(key: string): Promise<Binding | null>;
  setBinding(key: string, binding: Binding, ttlMs: number): Promise<void>;
}

function sessionKey(sessionId: string): string {
  return `session:${sessionId}`;
}

function bindingKey(key: string): string {
  return `binding:${createHash('sha256').update(key).digest('hex')}`;
}

export function createVoiceSessionStore(
  cache: Pick<Keyv, 'get' | 'set'> = standardCache(
    CacheKeys.LIVEKIT_SESSION,
    Time.ONE_HOUR,
    undefined,
    { throwOnErrors: true },
  ),
): VoiceSessionStore {
  return {
    async get(sessionId) {
      return ((await cache.get(sessionKey(sessionId))) as VoiceSessionRecord | undefined) ?? null;
    },
    async set(record) {
      await cache.set(sessionKey(record.sessionId), record, record.expiresAt - Date.now());
    },
    async getBinding(key) {
      return ((await cache.get(bindingKey(key))) as Binding | undefined) ?? null;
    },
    async setBinding(key, binding, ttlMs) {
      await cache.set(bindingKey(key), binding, ttlMs);
    },
  };
}
