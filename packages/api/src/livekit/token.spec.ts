import jwt from 'jsonwebtoken';
import type { TLiveKitConfig } from 'librechat-data-provider';
import { deriveRoomName, getLiveKitCredentials, isLiveKitEnabled, mintRoomToken } from './token';

const URL = 'wss://livekit.example.com';
const KEY = 'devkey';
const SECRET = 'secret-that-is-long-enough-for-livekit-hs256';
const config: TLiveKitConfig = { enabled: true };

function setCredentials() {
  process.env.LIVEKIT_URL = URL;
  process.env.LIVEKIT_API_KEY = KEY;
  process.env.LIVEKIT_API_SECRET = SECRET;
}

function clearCredentials() {
  delete process.env.LIVEKIT_URL;
  delete process.env.LIVEKIT_API_KEY;
  delete process.env.LIVEKIT_API_SECRET;
}

describe('LiveKit credentials and grants', () => {
  afterEach(clearCredentials);

  it('derives a stable opaque room per user and conversation', () => {
    const room = deriveRoomName('user-1', 'conversation-1');
    expect(room).toBe(deriveRoomName('user-1', 'conversation-1'));
    expect(room).not.toBe(deriveRoomName('user-2', 'conversation-1'));
    expect(room).toMatch(/^lc_[0-9a-f]{32}$/);
    expect(room).not.toContain('user-1');
  });

  it('enables only when config and every server credential exist', () => {
    clearCredentials();
    expect(getLiveKitCredentials()).toBeNull();
    setCredentials();
    delete process.env.LIVEKIT_API_SECRET;
    expect(isLiveKitEnabled(config)).toBe(false);
    setCredentials();
    expect(isLiveKitEnabled({ ...config, enabled: false })).toBe(false);
    expect(isLiveKitEnabled(config)).toBe(true);
  });

  it('mints a user and room bound token without LibreChat credentials', async () => {
    setCredentials();
    process.env.JWT_SECRET = 'librechat-secret';
    const { token, roomName, identity, url } = await mintRoomToken({
      userId: 'user-1',
      conversationId: 'conversation-1',
      sessionId: 'opaque-session',
      config,
    });
    const payload = jwt.verify(token, SECRET) as jwt.JwtPayload & {
      video?: Record<string, unknown>;
      roomConfig?: { agents?: Array<{ metadata?: string }> };
    };

    expect(() => jwt.verify(token, 'librechat-secret')).toThrow();
    expect(roomName).toBe(deriveRoomName('user-1', 'conversation-1'));
    expect(identity).toBe('user-1');
    expect(url).toBe(URL);
    expect(payload.sub).toBe('user-1');
    expect(payload.video).toMatchObject({
      room: roomName,
      roomJoin: true,
      canPublish: true,
      canSubscribe: true,
      canUpdateOwnMetadata: false,
    });
    expect(JSON.parse(payload.roomConfig?.agents?.[0]?.metadata ?? '{}')).toEqual({
      sessionId: 'opaque-session',
    });
  });
});
