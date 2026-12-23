import jwt from 'jsonwebtoken';
import { createHmac } from 'node:crypto';

export const AGENT_TRIGGER_SCOPE = 'agent_trigger';

type AgentTriggerRequest = {
  headers?: Record<string, string | string[] | undefined>;
  _isAgentTrigger?: boolean;
  body?: unknown;
};

/**
 * Generate a short-lived JWT token.
 * @param {String} userId - The ID of the user.
 * @param {String} [expireIn='5m'] - The expiration time for the token.
 * @returns {String} - The generated JWT token.
 */
export const generateShortLivedToken = (userId: string, expireIn: string = '5m'): string => {
  return jwt.sign({ id: userId }, process.env.JWT_SECRET!, {
    expiresIn: expireIn,
    algorithm: 'HS256',
  });
};

/** Mint the server-only identity used by durable agent trigger admission. */
export const generateAgentTriggerToken = (userId: string, expireIn: string = '60s'): string => {
  return jwt.sign({ id: userId, scope: AGENT_TRIGGER_SCOPE }, process.env.JWT_SECRET!, {
    expiresIn: expireIn,
    algorithm: 'HS256',
  });
};

/** Verify the signed trigger scope together with its explicit transport marker. */
export const isAgentTriggerRequest = (req?: AgentTriggerRequest): boolean => {
  if (req?.headers?.['x-lc-agent-trigger'] !== '1') {
    return false;
  }
  const auth = req.headers.authorization;
  const token = typeof auth === 'string' && auth.startsWith('Bearer ') ? auth.slice(7) : undefined;
  if (token == null) {
    return false;
  }
  try {
    const payload = jwt.verify(token, process.env.JWT_SECRET!, { algorithms: ['HS256'] });
    return typeof payload === 'object' && payload.scope === AGENT_TRIGGER_SCOPE;
  } catch {
    return false;
  }
};

/** Skip the shared loopback IP bucket while retaining per-user and concurrency limits. */
export const exemptAgentTriggerFromIpLimiter = (req?: AgentTriggerRequest): boolean =>
  typeof req?._isAgentTrigger === 'boolean' ? req._isAgentTrigger : isAgentTriggerRequest(req);

export const FIXED_SCHEDULE_SCOPE = 'fixed_schedule_v1';
export const VOICE_SESSION_SCOPE = 'voice_session_v1';
export const FIXED_SCHEDULE_DISPATCH_PATH = '/api/agents/chat/fixed/dispatch';

function fixedScheduleKey(secret: string): string {
  return createHmac('sha256', secret).update('librechat:fixed-schedule-dispatch:v1').digest('hex');
}

export function selectTriggerJwtKey(
  req: AgentTriggerRequest & { method?: string; originalUrl?: string; url?: string },
  secret: string | undefined,
): string | undefined {
  return secret && allowsTriggerBearer(FIXED_SCHEDULE_SCOPE, req)
    ? fixedScheduleKey(secret)
    : secret;
}

/** A fixed bearer is restricted to one body and cannot authorize a legacy chat POST. */
export function generateFixedScheduleToken(
  principal: { userId: string; tenantId?: string },
  digest: string,
  expiresIn = '60s',
): string {
  return jwt.sign(
    {
      id: principal.userId,
      tenantId: principal.tenantId ?? null,
      scope: FIXED_SCHEDULE_SCOPE,
      digest,
    },
    fixedScheduleKey(process.env.JWT_SECRET!),
    { expiresIn, algorithm: 'HS256' },
  );
}

export function verifyFixedScheduleToken(
  req: AgentTriggerRequest,
  principal: { id: string; tenantId?: string },
  digest: string,
): boolean {
  if (req.headers?.['x-lc-agent-trigger'] !== '1') return false;
  const auth = req.headers.authorization;
  if (typeof auth !== 'string' || !auth.startsWith('Bearer ')) return false;
  try {
    const payload = jwt.verify(auth.slice(7), fixedScheduleKey(process.env.JWT_SECRET!), {
      algorithms: ['HS256'],
    });
    return (
      typeof payload === 'object' &&
      payload.scope === FIXED_SCHEDULE_SCOPE &&
      payload.id === principal.id &&
      payload.tenantId === (principal.tenantId ?? null) &&
      payload.digest === digest
    );
  } catch {
    return false;
  }
}

export type VoiceCallbackPrincipal = {
  userId: string;
  tenantId?: string;
  sessionId: string;
  conversationId: string;
  revision: number;
};

/** A call-scoped worker bearer that cannot authorize unrelated agent routes or conversations. */
export function generateVoiceCallbackToken(
  principal: VoiceCallbackPrincipal,
  expiresIn = '30m',
): string {
  return jwt.sign(
    {
      id: principal.userId,
      tenantId: principal.tenantId ?? null,
      scope: VOICE_SESSION_SCOPE,
      sessionId: principal.sessionId,
      conversationId: principal.conversationId,
      revision: principal.revision,
    },
    process.env.JWT_SECRET!,
    { expiresIn, algorithm: 'HS256' },
  );
}

export function verifyVoiceCallbackToken(token: string, expected: VoiceCallbackPrincipal): boolean {
  const payload = readVoiceCallbackToken(token);
  return (
    payload != null &&
    payload.userId === expected.userId &&
    payload.tenantId === expected.tenantId &&
    payload.sessionId === expected.sessionId &&
    payload.conversationId === expected.conversationId &&
    payload.revision === expected.revision
  );
}

export function readVoiceCallbackToken(token: string): VoiceCallbackPrincipal | null {
  try {
    const payload = jwt.verify(token, process.env.JWT_SECRET!, { algorithms: ['HS256'] });
    if (
      typeof payload !== 'object' ||
      payload.scope !== VOICE_SESSION_SCOPE ||
      typeof payload.id !== 'string' ||
      (payload.tenantId != null && typeof payload.tenantId !== 'string') ||
      typeof payload.sessionId !== 'string' ||
      typeof payload.conversationId !== 'string' ||
      !Number.isSafeInteger(payload.revision)
    ) {
      return null;
    }
    return {
      userId: payload.id,
      ...(payload.tenantId != null && { tenantId: payload.tenantId }),
      sessionId: payload.sessionId,
      conversationId: payload.conversationId,
      revision: payload.revision,
    };
  } catch {
    return null;
  }
}

function allowsVoiceSessionBearer(
  req: AgentTriggerRequest & { method?: string; originalUrl?: string; url?: string },
  payload?: Record<string, unknown>,
): boolean {
  if (req.method !== 'POST') return false;
  try {
    const path = new URL(req.originalUrl ?? req.url ?? '', 'http://localhost').pathname.replace(
      /\/$/,
      '',
    );
    const callbackPath = `/sessions/${encodeURIComponent(String(payload?.sessionId ?? ''))}/generation`;
    if (
      path.endsWith(`/api/voice${callbackPath}`) ||
      path.endsWith(`/api/obarito/v1/voice${callbackPath}`)
    ) {
      return typeof payload?.sessionId === 'string';
    }
    if (
      !path.endsWith('/api/agents/chat') &&
      !path.endsWith('/api/agents/chat/agents') &&
      !path.endsWith('/api/agents/chat/abort')
    ) {
      return false;
    }
    const body = (req as { body?: unknown }).body;
    if (body == null || typeof body !== 'object' || Array.isArray(body)) return false;
    let conversationId: string | undefined;
    if ('conversationId' in body && typeof body.conversationId === 'string') {
      conversationId = body.conversationId;
    } else if ('streamId' in body && typeof body.streamId === 'string') {
      conversationId = body.streamId;
    }
    return (
      typeof payload?.sessionId === 'string' &&
      Number.isSafeInteger(payload.revision) &&
      typeof payload.conversationId === 'string' &&
      conversationId === payload.conversationId
    );
  } catch {
    return false;
  }
}

/** Trigger bearers have disjoint route allowlists. */
export function allowsTriggerBearer(
  scope: unknown,
  req: AgentTriggerRequest & { method?: string; originalUrl?: string; url?: string },
  payload?: Record<string, unknown>,
): boolean {
  if (scope === VOICE_SESSION_SCOPE) return allowsVoiceSessionBearer(req, payload);
  if (scope !== AGENT_TRIGGER_SCOPE && scope !== FIXED_SCHEDULE_SCOPE) return true;
  if (req.method !== 'POST' || req.headers?.['x-lc-agent-trigger'] !== '1') return false;
  try {
    const path = new URL(req.originalUrl ?? req.url ?? '', 'http://localhost').pathname.replace(
      /\/$/,
      '',
    );
    return scope === FIXED_SCHEDULE_SCOPE
      ? path.endsWith(FIXED_SCHEDULE_DISPATCH_PATH)
      : ['/api/agents/chat/agents', '/api/agents/chat/steer/deliver'].some((suffix) =>
          path.endsWith(suffix),
        );
  } catch {
    return false;
  }
}
