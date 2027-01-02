/** Limit the web adapter to the configured model and its own chat transport. */
export function obaritoChatRoute(
  method: string,
  path: string,
  body: Record<string, unknown> | undefined,
  model: string | undefined,
): 'submit' | 'transport' | null {
  if (
    method === 'POST' &&
    path === '/agents/chat/OBARITO' &&
    model &&
    body?.endpoint === 'OBARITO' &&
    (body.endpointType == null || body.endpointType === 'custom') &&
    body.model === model &&
    body.agent_id == null &&
    (body.spec == null || body.spec === 'obarito')
  ) {
    return 'submit';
  }
  if (
    (method === 'GET' &&
      /^\/agents\/chat\/(active|(?:stream|status)\/[a-zA-Z0-9_-]+)$/.test(path)) ||
    (method === 'POST' && path === '/agents/chat/abort')
  ) {
    return 'transport';
  }
  return null;
}

export type ObaritoAction = {
  capability: string;
  version: '1';
  pendingApproval: boolean;
  metadata: Record<string, unknown>;
};

const ACTIONS = new Set([
  'interface.preference',
  'knowledge.contribution.prepare',
  'knowledge.contribution.consent',
  'knowledge.contribution.review',
  'knowledge.review',
  'knowledge.contribution.withdraw',
  'memory.list',
  'memory.save',
  'memory.correct',
  'memory.forget',
  'memory.revoke',
  'memory.restore',
  'personal.context.get',
  'personal.context.list',
  'personal.profile.get',
  'personal.profile.set',
  'assistant.profile.get',
  'assistant.profile.set',
  'task.create',
  'task.find',
  'task.update',
  'document.store',
  'document.retrieve',
  'conversation.find',
  'conversation.output.retrieve',
  'contribution.draft',
  'contribution.consent',
  'contribution.list',
  'contribution.publish',
  'contribution.review',
  'contribution.withdraw',
]);

const READ_ONLY = new Set([
  'memory.list',
  'personal.context.get',
  'personal.context.list',
  'personal.profile.get',
  'assistant.profile.get',
  'task.find',
  'document.retrieve',
  'conversation.find',
  'conversation.output.retrieve',
  'contribution.list',
]);
const FORBIDDEN = new Set([
  'actor',
  'actorid',
  'tenant',
  'tenantid',
  'userid',
  'accountid',
  'authorization',
  'cookie',
  'token',
  'secret',
  'apikey',
]);

function safeMetadata(value: unknown): value is Record<string, unknown> {
  if (value == null || typeof value !== 'object' || Array.isArray(value)) return false;
  try {
    const json = JSON.stringify(value);
    if (json.length > 64 * 1024) return false;
    const stack: [string, unknown][] = Object.entries(value);
    while (stack.length > 0) {
      const [key, child] = stack.pop() as [string, unknown];
      if (FORBIDDEN.has(key.toLowerCase())) return false;
      if (child != null && typeof child === 'object') {
        if (Array.isArray(child)) {
          if (child.length > 256) return false;
          stack.push(...child.map((item, index) => [String(index), item] as [string, unknown]));
        } else {
          const entries = Object.entries(child);
          if (entries.length > 128) return false;
          stack.push(...entries);
        }
      }
    }
    return true;
  } catch {
    return false;
  }
}

const semanticAction = (value: Record<string, unknown>): ObaritoAction | undefined => {
  const roots: Record<string, string> = {
    'memory.propose': '/api/platform/memory',
    'task.propose': '/api/platform/tasks',
    'document.propose': '/api/platform/assets',
    'workspace.propose': '/api/platform/workspace',
    'contribution.propose': '/api/platform/contributor',
  };
  const keys = new Set([
    'schemaVersion',
    'type',
    'actionId',
    'resourceRoot',
    'title',
    'text',
    'operation',
    'target',
    'language',
    'citations',
    'evidenceIds',
    'consentRequested',
  ]);
  if (!Object.keys(value).every((key) => keys.has(key))) return;
  const type = typeof value.type === 'string' ? value.type : undefined;
  const citation = (item: unknown) =>
    record(item) &&
    Object.keys(item).every((key) => key === 'sourceId' || key === 'revisionId') &&
    bounded(item.sourceId, 1, 256) &&
    bounded(item.revisionId, 1, 256);
  if (
    value.schemaVersion !== '1.0.0' ||
    !type ||
    !Object.prototype.hasOwnProperty.call(roots, type) ||
    !bounded(value.actionId, 1, 256) ||
    value.resourceRoot !== roots[type] ||
    !nonblank(value.title, 1, 256) ||
    !nonblank(value.text, 1, 16_000) ||
    !Array.isArray(value.citations) ||
    value.citations.length > 128 ||
    !value.citations.every(citation)
  ) {
    return;
  }
  if (type === 'contribution.propose') {
    if (
      !bounded(value.language, 1, 35) ||
      value.consentRequested !== false ||
      !Array.isArray(value.evidenceIds) ||
      value.evidenceIds.length === 0 ||
      value.evidenceIds.length > 128 ||
      !value.evidenceIds.every((entry) => bounded(entry, 1, 513))
    ) {
      return;
    }
  } else if (
    value.language !== undefined ||
    value.consentRequested !== undefined ||
    value.evidenceIds !== undefined
  ) {
    return;
  }
  let operation = value.operation;
  if (operation === undefined) {
    if (type === 'memory.propose') operation = 'save';
    else if (type === 'task.propose') operation = 'create';
    else if (type === 'document.propose') operation = 'store';
  }
  const targetRequired =
    (type === 'memory.propose' && operation !== 'save') ||
    (type === 'task.propose' && operation !== 'create') ||
    (type === 'document.propose' && operation === 'retrieve');
  if (
    (type === 'memory.propose' && !['save', 'correct', 'forget'].includes(String(operation))) ||
    (type === 'task.propose' && !['create', 'update', 'complete'].includes(String(operation))) ||
    (type === 'document.propose' && !['store', 'retrieve'].includes(String(operation))) ||
    (type === 'contribution.propose' && value.operation !== undefined) ||
    (targetRequired && !bounded(value.target, 1, 256)) ||
    (!targetRequired && value.target !== undefined)
  ) {
    return;
  }
  let capability: string;
  let metadata: Record<string, unknown>;
  if (type === 'memory.propose') {
    capability = 'memory.save';
    if (operation === 'correct') capability = 'memory.correct';
    else if (operation === 'forget') capability = 'memory.revoke';
    metadata =
      operation === 'save'
        ? { kind: 'fact', content: value.text }
        : {
            target: value.target,
            ...(operation === 'correct' ? { content: value.text, reason: value.title } : {}),
          };
  } else if (type === 'task.propose') {
    capability = operation === 'create' ? 'task.create' : 'task.update';
    if (operation === 'create') {
      metadata = { title: value.title, note: value.text };
    } else {
      metadata = { target: value.target };
      if (operation === 'complete') metadata.state = 'completed';
      else Object.assign(metadata, { title: value.title, note: value.text });
    }
  } else if (type === 'document.propose') {
    capability = operation === 'retrieve' ? 'document.retrieve' : 'document.store';
    metadata =
      operation === 'retrieve'
        ? { target: value.target }
        : {
            name: value.title,
            mediaType: 'text/markdown',
            content: value.text,
            provenance: {
              kind: 'inference-action',
              actionId: value.actionId,
              citations: value.citations,
            },
          };
  } else if (type === 'contribution.propose') {
    capability = 'knowledge.contribution.prepare';
    metadata = {
      proposalId: value.actionId,
      kind: 'service',
      label: value.title,
      aliases: [],
      language: contributionLanguage(value.language, value.text),
      predicate: 'Conversational contribution',
      value: value.text,
      rights: {
        retrieve: true,
        redistribute: false,
        commercialize: false,
        train: false,
        publicAuthorized: false,
      },
    };
  } else {
    return;
  }
  return { capability, version: '1', pendingApproval: true, metadata };
};

export function validateObaritoActions(
  value: unknown,
  policy: { account: boolean; scopes: readonly string[] },
): ObaritoAction[] | undefined {
  if (!Array.isArray(value) || value.length > 8) return;
  const result: ObaritoAction[] = [];
  for (const candidate of value) {
    if (candidate == null || typeof candidate !== 'object' || Array.isArray(candidate)) return;
    const action = candidate as Record<string, unknown>;
    if (action.type !== undefined) {
      const translated = semanticAction(action);
      if (!translated) return;
      if (!policy.account) return;
      result.push(translated);
      continue;
    }
    const capability = action.capability;
    if (
      typeof capability !== 'string' ||
      !ACTIONS.has(capability) ||
      action.version !== '1' ||
      typeof action.pendingApproval !== 'boolean' ||
      !safeMetadata(action.metadata)
    ) {
      return;
    }
    const mutating = !READ_ONLY.has(capability);
    if (!policy.account || (mutating && action.pendingApproval !== true)) return;
    result.push({
      capability,
      version: '1',
      pendingApproval: action.pendingApproval,
      metadata: action.metadata,
    });
  }
  return result;
}

const PERSONAL_OPERATIONS = new Set([
  'personal.context.get',
  'personal.context.list',
  'personal.context.revoke',
  'personal.profile.get',
  'personal.profile.set',
  'assistant.profile.get',
  'assistant.profile.set',
  'memory.list',
  'memory.save',
  'memory.correct',
  'memory.revoke',
  'memory.restore',
  'task.create',
  'task.find',
  'task.update',
  'document.store',
  'document.retrieve',
  'conversation.find',
  'conversation.output.retrieve',
  'contribution.draft',
  'contribution.consent',
  'contribution.list',
  'contribution.publish',
  'contribution.review',
  'contribution.withdraw',
]);

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-7][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const MEDIA_TYPE = /^[a-z0-9!#$&^_.+-]+\/[a-z0-9!#$&^_.+-]+$/;
const DATE_TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/;
const MEMORY_KINDS = new Set(['fact', 'decision', 'preference', 'summary']);
const TASK_STATES = new Set(['open', 'in_progress', 'completed', 'cancelled']);
const RESPONSE_STYLES = new Set(['concise', 'balanced', 'detailed']);

const objectKeys = (value: Record<string, unknown>, keys: readonly string[]): boolean => {
  const allowed = new Set(keys);
  return Object.keys(value).every((key) => allowed.has(key));
};
const uuid = (value: unknown): value is string => typeof value === 'string' && UUID.test(value);
const bounded = (value: unknown, min: number, max: number): value is string =>
  typeof value === 'string' && value.length >= min && value.length <= max;
const nonblank = (value: unknown, min: number, max: number): value is string =>
  bounded(value, min, max) && value.trim().length > 0;
const trimmed = (value: unknown, max: number): value is string =>
  bounded(value, 1, max) && value === value.trim();
const integer = (value: unknown, min: number, max = Number.MAX_SAFE_INTEGER): value is number =>
  Number.isSafeInteger(value) && (value as number) >= min && (value as number) <= max;
const record = (value: unknown): value is Record<string, unknown> =>
  value != null && typeof value === 'object' && !Array.isArray(value) && safeMetadata(value);
const empty = (value: Record<string, unknown>) => objectKeys(value, []);
const dateTime = (value: unknown): value is string =>
  typeof value === 'string' && DATE_TIME.test(value) && !Number.isNaN(Date.parse(value));
const optionalOr = (value: unknown, check: (item: unknown) => boolean) =>
  value === undefined || check(value);

const contributionLanguage = (language: unknown, content: unknown): string => {
  const preferred = typeof language === 'string' ? language : 'en';
  if (typeof content !== 'string') return preferred;
  if (preferred.toLowerCase().split(/[-_;]/)[0] !== 'en') return preferred;
  const bengali = (content.match(/[\u0980-\u09ff]/gu) ?? []).length;
  const other = (content.match(/\p{L}/gu) ?? []).length - bengali;
  return bengali > other ? 'bn' : preferred;
};

function validArguments(operation: string, args: Record<string, unknown>): boolean {
  switch (operation) {
    case 'personal.context.get':
      return (
        objectKeys(args, ['grantId', 'purpose']) &&
        uuid(args.grantId) &&
        args.purpose === 'automatic_assistant_context'
      );
    case 'personal.context.list':
    case 'personal.profile.get':
    case 'assistant.profile.get':
    case 'contribution.list':
      return empty(args);
    case 'personal.context.revoke':
      return (
        objectKeys(args, ['grantId', 'expectedVersion']) &&
        uuid(args.grantId) &&
        integer(args.expectedVersion, 1)
      );
    case 'personal.profile.set':
      return (
        objectKeys(args, ['displayName', 'selfIntroduction', 'expectedVersion']) &&
        trimmed(args.displayName, 200) &&
        bounded(args.selfIntroduction, 0, 10_000) &&
        optionalOr(args.expectedVersion, (value) => integer(value, 0))
      );
    case 'assistant.profile.set':
      return (
        objectKeys(args, [
          'displayName',
          'responseStyle',
          'language',
          'usePersonalMemory',
          'expectedVersion',
        ]) &&
        trimmed(args.displayName, 200) &&
        typeof args.responseStyle === 'string' &&
        RESPONSE_STYLES.has(args.responseStyle) &&
        bounded(args.language, 1, 35) &&
        typeof args.usePersonalMemory === 'boolean' &&
        optionalOr(args.expectedVersion, (value) => integer(value, 0))
      );
    case 'memory.list':
      return (
        objectKeys(args, ['limit']) && optionalOr(args.limit, (value) => integer(value, 1, 100))
      );
    case 'memory.save':
      return (
        objectKeys(args, [
          'kind',
          'content',
          'consentId',
          'sourceRevisionId',
          'sourceProvenance',
        ]) &&
        typeof args.kind === 'string' &&
        MEMORY_KINDS.has(args.kind) &&
        bounded(args.content, 1, 200_000) &&
        uuid(args.consentId) &&
        optionalOr(args.sourceRevisionId, (value) => value === null || uuid(value)) &&
        optionalOr(args.sourceProvenance, record)
      );
    case 'memory.correct':
      return (
        objectKeys(args, ['memoryId', 'expectedVersion', 'kind', 'content', 'reason']) &&
        uuid(args.memoryId) &&
        integer(args.expectedVersion, 1) &&
        optionalOr(args.kind, (value) => typeof value === 'string' && MEMORY_KINDS.has(value)) &&
        optionalOr(args.content, (value) => bounded(value, 1, 200_000)) &&
        nonblank(args.reason, 1, 1_000) &&
        (args.kind !== undefined || args.content !== undefined)
      );
    case 'memory.revoke':
    case 'memory.restore':
      return (
        objectKeys(args, ['memoryId', 'expectedVersion']) &&
        uuid(args.memoryId) &&
        integer(args.expectedVersion, 1)
      );
    case 'task.create':
      return (
        objectKeys(args, ['title', 'note', 'dueAt']) &&
        trimmed(args.title, 500) &&
        optionalOr(args.note, (value) => bounded(value, 0, 20_000)) &&
        optionalOr(args.dueAt, (value) => value === null || dateTime(value))
      );
    case 'task.find':
      return (
        objectKeys(args, ['state', 'limit']) &&
        optionalOr(args.state, (value) => typeof value === 'string' && TASK_STATES.has(value)) &&
        optionalOr(args.limit, (value) => integer(value, 1, 100))
      );
    case 'task.update':
      return (
        objectKeys(args, ['taskId', 'expectedVersion', 'title', 'note', 'dueAt', 'state']) &&
        uuid(args.taskId) &&
        integer(args.expectedVersion, 1) &&
        optionalOr(args.title, (value) => trimmed(value, 500)) &&
        optionalOr(args.note, (value) => bounded(value, 0, 20_000)) &&
        optionalOr(args.dueAt, (value) => value === null || dateTime(value)) &&
        optionalOr(args.state, (value) => typeof value === 'string' && TASK_STATES.has(value)) &&
        [args.title, args.note, args.dueAt, args.state].some((value) => value !== undefined)
      );
    case 'document.store':
      return (
        objectKeys(args, ['name', 'mediaType', 'content', 'provenance']) &&
        bounded(args.name, 1, 500) &&
        typeof args.mediaType === 'string' &&
        MEDIA_TYPE.test(args.mediaType) &&
        bounded(args.content, 0, 2_000_000) &&
        record(args.provenance)
      );
    case 'document.retrieve':
      return objectKeys(args, ['documentId']) && uuid(args.documentId);
    case 'conversation.find':
      return (
        objectKeys(args, ['conversationId', 'limit']) &&
        optionalOr(args.conversationId, uuid) &&
        optionalOr(args.limit, (value) => integer(value, 1, 100))
      );
    case 'conversation.output.retrieve':
      return objectKeys(args, ['outputId']) && uuid(args.outputId);
    case 'contribution.draft':
      return (
        objectKeys(args, [
          'title',
          'content',
          'sourceIds',
          'rights',
          'consentId',
          'consentRevision',
        ]) &&
        trimmed(args.title, 500) &&
        bounded(args.content, 1, 200_000) &&
        optionalOr(
          args.sourceIds,
          (value) => Array.isArray(value) && value.length <= 100 && value.every(uuid),
        ) &&
        optionalOr(args.rights, record) &&
        uuid(args.consentId) &&
        integer(args.consentRevision, 1)
      );
    case 'contribution.consent':
      return (
        objectKeys(args, ['consentId', 'consentRevision']) &&
        uuid(args.consentId) &&
        integer(args.consentRevision, 1)
      );
    case 'contribution.publish':
      return (
        objectKeys(args, ['contributionId', 'expectedVersion', 'publicationId', 'revisionId']) &&
        uuid(args.contributionId) &&
        integer(args.expectedVersion, 1) &&
        uuid(args.publicationId) &&
        uuid(args.revisionId)
      );
    case 'contribution.review':
      return (
        objectKeys(args, [
          'contributionId',
          'expectedVersion',
          'revisionId',
          'title',
          'content',
          'sourceIds',
          'rights',
          'reason',
        ]) &&
        uuid(args.contributionId) &&
        integer(args.expectedVersion, 1) &&
        uuid(args.revisionId) &&
        optionalOr(args.title, (value) => trimmed(value, 500)) &&
        optionalOr(args.content, (value) => bounded(value, 1, 200_000)) &&
        optionalOr(
          args.sourceIds,
          (value) => Array.isArray(value) && value.length <= 100 && value.every(uuid),
        ) &&
        optionalOr(args.rights, record) &&
        nonblank(args.reason, 1, 1_000) &&
        [args.title, args.content, args.sourceIds, args.rights].some((value) => value !== undefined)
      );
    case 'contribution.withdraw':
      return (
        objectKeys(args, ['contributionId', 'expectedVersion', 'reason']) &&
        uuid(args.contributionId) &&
        integer(args.expectedVersion, 1) &&
        nonblank(args.reason, 1, 1_000)
      );
    default:
      return false;
  }
}

export function validatePersonalAction(value: unknown):
  | {
      operationId: string;
      operation: string;
      arguments: Record<string, unknown>;
    }
  | undefined {
  if (value == null || typeof value !== 'object' || Array.isArray(value)) return;
  const body = value as Record<string, unknown>;
  if (
    typeof body.operationId !== 'string' ||
    !UUID.test(body.operationId) ||
    typeof body.operation !== 'string' ||
    !PERSONAL_OPERATIONS.has(body.operation) ||
    !safeMetadata(body.arguments) ||
    !validArguments(body.operation, body.arguments)
  ) {
    return;
  }
  return {
    operationId: body.operationId,
    operation: body.operation,
    arguments: body.arguments,
  };
}
