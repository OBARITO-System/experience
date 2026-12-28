import { Buffer } from 'node:buffer';

const MAX_COMPLETED_TURNS = 16;
const MAX_TURN_ID_LENGTH = 128;
const MAX_PROPOSAL_LENGTH = 16000;
const MAX_CITATIONS = 64;
const MAX_CONTINUATION_BYTES = 256 * 1024;
const RESULT = /<!--OBARITO_RESULT:([A-Za-z0-9_-]+)-->/g;

export interface VoiceDurableMessage {
  messageId?: unknown;
  content?: unknown;
  text?: unknown;
  isCreatedByUser?: unknown;
  unfinished?: unknown;
  error?: unknown;
  status?: unknown;
  finish_reason?: unknown;
  citations?: unknown;
  actions?: unknown;
}

export interface VoiceCompletedProposal {
  schemaVersion: 1;
  kind: 'text';
  id: string;
  content: string;
  citations: Record<string, unknown>[];
  actions: [];
  status: 'completed';
}

export interface VoiceCompletedTurn {
  turnId: string;
  turnSequence: number;
  assistant: VoiceCompletedProposal;
}

export interface VoiceContinuation {
  schemaVersion: 1;
  conversationId: string;
  turnId: string;
  turnSequence: number;
  actor: { subjectId: string; tenantId: string; scopes: string[] };
  completedTurns: VoiceCompletedTurn[];
}

const text = (value: unknown): string | undefined =>
  typeof value === 'string' && value.length <= MAX_PROPOSAL_LENGTH ? value : undefined;

const citations = (value: unknown): Record<string, unknown>[] | undefined => {
  if (!Array.isArray(value) || value.length > MAX_CITATIONS) return;
  const result = value.filter(
    (item): item is Record<string, unknown> =>
      item != null &&
      typeof item === 'object' &&
      typeof item.sourceId === 'string' &&
      typeof item.revisionId === 'string',
  );
  return result.length === value.length ? result : undefined;
};

function proposal(message: VoiceDurableMessage): VoiceCompletedProposal | undefined {
  if (
    message.isCreatedByUser === true ||
    message.unfinished === true ||
    message.error === true ||
    ['failed', 'cancelled', 'interrupted'].includes(String(message.status)) ||
    ['incomplete', 'cancelled', 'error'].includes(String(message.finish_reason))
  ) {
    return;
  }
  const raw = text(message.text) ?? text(message.content);
  if (!raw || raw.length === 0) return;
  const matches = [...raw.matchAll(RESULT)];
  const match = matches[matches.length - 1];
  if (match) {
    try {
      const parsed = JSON.parse(Buffer.from(match[1], 'base64url').toString('utf8'));
      const content = text(parsed?.content);
      const cited = citations(parsed?.citations);
      if (
        parsed?.schemaVersion !== 1 ||
        parsed?.kind !== 'text' ||
        parsed?.status !== 'completed' ||
        typeof parsed?.id !== 'string' ||
        !content ||
        !cited ||
        !Array.isArray(parsed?.actions) ||
        parsed.actions.length !== 0
      ) {
        return;
      }
      return {
        schemaVersion: 1,
        kind: 'text',
        id: parsed.id.slice(0, MAX_TURN_ID_LENGTH),
        content,
        citations: cited,
        actions: [],
        status: 'completed',
      };
    } catch {
      return;
    }
  }
  const cited = citations(message.citations ?? []);
  if (
    !cited ||
    (Array.isArray(message.actions) && message.actions.length !== 0) ||
    typeof message.messageId !== 'string'
  ) {
    return;
  }
  return {
    schemaVersion: 1,
    kind: 'text',
    id: message.messageId.slice(0, MAX_TURN_ID_LENGTH),
    content: raw,
    citations: cited,
    actions: [],
    status: 'completed',
  };
}

/** Projects durable completed assistant proposals; it never reads stream deltas. */
export function createVoiceContinuation(input: {
  conversationId: string;
  turnId: string;
  actor: { subjectId: string; tenantId: string; scopes: string[] };
  messages: VoiceDurableMessage[];
}): VoiceContinuation | undefined {
  if (
    !input.turnId ||
    input.turnId.length > MAX_TURN_ID_LENGTH ||
    !input.actor.subjectId ||
    !input.actor.tenantId ||
    !input.actor.scopes.includes('inference:answer')
  ) {
    return;
  }
  const completedTurns: VoiceCompletedTurn[] = [];
  for (const message of input.messages.slice(-MAX_COMPLETED_TURNS)) {
    const assistant = proposal(message);
    if (!assistant || typeof message.messageId !== 'string' || !message.messageId) continue;
    completedTurns.push({
      turnId: message.messageId.slice(0, MAX_TURN_ID_LENGTH),
      turnSequence: completedTurns.length + 1,
      assistant,
    });
  }
  const value: VoiceContinuation = {
    schemaVersion: 1,
    conversationId: input.conversationId,
    turnId: input.turnId,
    turnSequence: completedTurns.length + 1,
    actor: {
      subjectId: input.actor.subjectId,
      tenantId: input.actor.tenantId,
      scopes: [...new Set(input.actor.scopes)].slice(0, 16),
    },
    completedTurns,
  };
  return Buffer.byteLength(JSON.stringify(value), 'utf8') <= MAX_CONTINUATION_BYTES
    ? value
    : undefined;
}
