import { supportedLocales } from '~/locales/resolve';

export const RESULT_KINDS = [
  'text',
  'list',
  'table',
  'map',
  'chart',
  'document',
  'code',
  'form',
  'calendar',
  'booking',
  'approval',
  'payment',
] as const;
export const RESULT_STATUSES = ['pending', 'completed', 'failed', 'cancelled'] as const;

export type ResultKind = (typeof RESULT_KINDS)[number];

export type ResultAction = {
  capability: string;
  version: string | number;
  pendingApproval: boolean;
  label?: string;
  metadata?: Record<string, unknown>;
};

export type ObaritoResult = {
  schemaVersion: number;
  kind: ResultKind;
  id: string;
  content: unknown;
  citations?: Array<{
    sourceId: string;
    revisionId: string;
    entityId?: string;
    claimId?: string;
    publicationId?: string;
    sourceIds?: string[];
    observedAt?: string;
    verificationStatus?: string;
    qualityStatus?: string;
    uri?: string;
    label?: string;
    attribution?: string;
  }>;
  actions?: ResultAction[];
  status: string;
};

type ParsedResult =
  | { ok: true; result: ObaritoResult; prefix: string }
  | { ok: false; error: 'malformed' };

const MARKER = /<!--OBARITO_RESULT:([A-Za-z0-9_-]+)-->/g;
const MAX_MARKER_BYTES = 256 * 1024;

const text = (value: unknown): value is string =>
  typeof value === 'string' && value.trim().length > 0 && value.length <= 4096;

const object = (value: unknown): value is Record<string, unknown> =>
  value != null && typeof value === 'object' && !Array.isArray(value);

const validPreferenceAction = (value: Record<string, unknown>) => {
  if (value.capability !== 'interface.preference') return true;
  const metadata = value.metadata;
  if (value.version !== 1 || value.pendingApproval !== false || !object(metadata)) return false;
  const entries = Object.entries(metadata);
  return (
    entries.length > 0 &&
    entries.every(([key, item]) => {
      if (key === 'theme') return item === 'light' || item === 'dark' || item === 'system';
      if (key === 'uiScale') {
        return typeof item === 'number' && Number.isFinite(item) && item >= 0.5 && item <= 1.5;
      }
      if (key === 'scaleDelta') {
        return (
          typeof item === 'number' && Number.isFinite(item) && item !== 0 && Math.abs(item) <= 0.5
        );
      }
      if (key === 'locale') {
        return typeof item === 'string' && (supportedLocales as readonly string[]).includes(item);
      }
      return false;
    })
  );
};

const validAction = (value: unknown): value is ResultAction =>
  object(value) &&
  text(value.capability) &&
  (typeof value.version === 'string' || typeof value.version === 'number') &&
  typeof value.pendingApproval === 'boolean' &&
  (value.label == null || text(value.label)) &&
  (value.metadata == null || object(value.metadata)) &&
  validPreferenceAction(value) &&
  !Object.keys(value).some((key) => /script|url|javascript/i.test(key));

const validContent = (kind: ResultKind, content: unknown): boolean => {
  if (kind === 'text' || kind === 'document' || kind === 'code') {
    return typeof content === 'string' && content.length <= MAX_MARKER_BYTES;
  }
  if (kind === 'list') {
    return (
      Array.isArray(content) &&
      content.length <= 1000 &&
      content.every((value) => text(value) || object(value))
    );
  }
  if (kind === 'table') {
    return (
      object(content) &&
      Array.isArray(content.columns) &&
      content.columns.length <= 100 &&
      content.columns.every(text) &&
      Array.isArray(content.rows) &&
      content.rows.length <= 1000
    );
  }
  return object(content);
};

const decode = (value: string): string => {
  if (value.length > Math.ceil((MAX_MARKER_BYTES * 4) / 3)) {
    throw new Error('large result');
  }
  const normalized = value.replace(/-/g, '+').replace(/_/g, '/');
  const padded = normalized.padEnd(Math.ceil(normalized.length / 4) * 4, '=');
  const binary = atob(padded);
  const bytes = Uint8Array.from(binary, (char) => char.charCodeAt(0));
  return new TextDecoder().decode(bytes);
};

const validate = (value: unknown): ObaritoResult | null => {
  if (
    !object(value) ||
    value.schemaVersion !== 1 ||
    typeof value.kind !== 'string' ||
    !RESULT_KINDS.includes(value.kind as ResultKind) ||
    !text(value.id) ||
    !RESULT_STATUSES.includes(value.status as (typeof RESULT_STATUSES)[number]) ||
    !validContent(value.kind as ResultKind, value.content) ||
    (value.citations != null &&
      (!Array.isArray(value.citations) ||
        value.citations.length > 100 ||
        !value.citations.every(
          (citation) => object(citation) && text(citation.sourceId) && text(citation.revisionId),
        ))) ||
    (value.actions != null &&
      (!Array.isArray(value.actions) ||
        value.actions.length > 20 ||
        !value.actions.every(validAction)))
  ) {
    return null;
  }
  return value as ObaritoResult;
};

export function parseResult(content: string): ParsedResult | null {
  const matches = [...content.matchAll(MARKER)];
  if (matches.length === 0) return null;
  if (matches.length !== 1) return { ok: false, error: 'malformed' };

  try {
    const match = matches[0];
    const result = validate(JSON.parse(decode(match[1])));
    if (!result) return { ok: false, error: 'malformed' };
    const prefix = `${content.slice(0, match.index)}${content.slice((match.index ?? 0) + match[0].length)}`;
    return { ok: true, result, prefix: prefix.trim() };
  } catch {
    return { ok: false, error: 'malformed' };
  }
}
