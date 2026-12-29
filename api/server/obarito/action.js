const crypto = require('crypto');
const { validatePersonalAction } = require('@librechat/api');
const { knowledgeHeaders } = require('./knowledgeAuth');
const { COOKIE } = require('./session');

const JSON_TYPE = 'application/json';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-7][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const PUBLIC_RIGHTS = {
  retrieve: true,
  redistribute: true,
  commercialize: false,
  train: false,
  publicAuthorized: true,
};
const RESULT = /<!--OBARITO_RESULT:([A-Za-z0-9_-]+)-->/g;
const CONFIRM =
  /^(?:(?:yes|yep|correct)[,.! ]*)?(?:please )?(?:confirm|approve|do it|go ahead|publish (?:it|this)|withdraw (?:it|this)|forget (?:it|everything)|correct (?:it|this))[,.! ]*$/i;
const REJECT =
  /^(?:(?:no|nope)(?:[,.! ]+(?:cancel|stop|do not|don't|not now))?|(?:cancel|stop|do not|don't|not now))[,.! ]*$/i;
const MAX_RESULT_BYTES = 128 * 1024;
const READ_ONLY = new Set([
  'personal.context.get',
  'personal.context.list',
  'personal.profile.get',
  'assistant.profile.get',
  'memory.list',
  'task.find',
  'document.retrieve',
  'conversation.find',
  'conversation.output.retrieve',
  'contribution.list',
]);
const OPERATION = new Map([
  ['knowledge.contribution.review', 'contribution.review'],
  ['knowledge.contribution.withdraw', 'contribution.withdraw'],
  ['memory.forget', 'memory.revoke'],
]);
const DESTRUCTIVE = new Set([
  'knowledge.contribution.prepare',
  'knowledge.contribution.consent',
  'knowledge.contribution.review',
  'knowledge.contribution.withdraw',
  'memory.forget',
  'memory.revoke',
  'memory.correct',
  'personal.context.revoke',
  'contribution.publish',
  'contribution.review',
  'contribution.withdraw',
  'knowledge.contribution.review',
  'knowledge.contribution.withdraw',
]);

const failure = (code) => Object.assign(new Error(code), { code });

const resultOf = (content) => {
  if (typeof content !== 'string' || Buffer.byteLength(content, 'utf8') > MAX_RESULT_BYTES) return;
  const matches = [...content.matchAll(RESULT)];
  const match = matches.at(-1);
  if (!match) return;
  try {
    const decoded = Buffer.from(match[1], 'base64url');
    if (decoded.byteLength > MAX_RESULT_BYTES) return;
    return JSON.parse(decoded.toString('utf8'));
  } catch {
    return;
  }
};

const pendingAction = (messages) => {
  if (!Array.isArray(messages) || messages.length === 0) return;
  const lastUser = messages.map((message) => message?.role).lastIndexOf('user');
  const prior = lastUser < 0 ? messages : messages.slice(0, lastUser);
  for (let index = prior.length - 1; index >= 0; index -= 1) {
    const message = prior[index];
    if (message?.role !== 'assistant') continue;
    const result = resultOf(message.content);
    if (!result || !Array.isArray(result.actions) || result.actions.length !== 1) continue;
    const action = result.actions[0];
    return action?.pendingApproval === true ? action : undefined;
  }
};

const confirmation = (value) => {
  const text = typeof value === 'string' ? value.trim() : '';
  if (REJECT.test(text)) return 'rejected';
  return CONFIRM.test(text) ? 'confirmed' : undefined;
};

const operationOf = (capability) => OPERATION.get(capability) ?? capability;

const requestOf = (action, actorId) => {
  const operation = operationOf(action.capability);
  const digest = crypto
    .createHash('sha256')
    .update(`${actorId}\0${operation}\0${JSON.stringify(action.metadata)}`)
    .digest();
  digest[6] = (digest[6] & 0x0f) | 0x40;
  digest[8] = (digest[8] & 0x3f) | 0x80;
  const hex = digest.subarray(0, 16).toString('hex');
  const operationId = `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(
    16,
    20,
  )}-${hex.slice(20)}`;
  const request = validatePersonalAction({
    operationId,
    operation,
    arguments: action.metadata,
  });
  if (!request) throw failure('INVALID_PERSONAL_ACTION');
  return request;
};

const executeKnowledge = async ({ action, actor, config, fetcher, idempotencyKey, user }) => {
  const metadata = action.metadata;
  let path;
  let body;
  if (action.capability === 'knowledge.contribution.prepare') {
    const keys = new Set([
      'kind',
      'label',
      'aliases',
      'language',
      'predicate',
      'value',
      'attribution',
      'licenseRef',
      'rights',
      'query',
    ]);
    const rights = metadata.rights;
    if (
      !Object.keys(metadata).every((key) => keys.has(key)) ||
      typeof metadata.kind !== 'string' ||
      typeof metadata.label !== 'string' ||
      typeof metadata.language !== 'string' ||
      typeof metadata.predicate !== 'string' ||
      metadata.value === undefined ||
      (metadata.aliases !== undefined && !Array.isArray(metadata.aliases)) ||
      (metadata.licenseRef !== undefined &&
        (typeof metadata.licenseRef !== 'string' ||
          !metadata.licenseRef.trim() ||
          metadata.licenseRef.length > 500)) ||
      (metadata.query !== undefined &&
        (typeof metadata.query !== 'string' ||
          !metadata.query.trim() ||
          metadata.query.length > 500)) ||
      !rights ||
      typeof rights !== 'object' ||
      Array.isArray(rights) ||
      !Object.keys(PUBLIC_RIGHTS).every(
        (key) => typeof rights[key] === 'boolean' && rights[key] === PUBLIC_RIGHTS[key],
      )
    ) {
      throw failure('INVALID_KNOWLEDGE_ACTION');
    }
    path = '/v1/knowledge/contributions/prepare';
    const displayName =
      typeof actor.displayName === 'string' && actor.displayName.trim()
        ? actor.displayName.trim().slice(0, 500)
        : 'the authenticated OBARITO contributor';
    body = {
      ...metadata,
      attribution: `Contributed to OBARITO by ${displayName}`,
      rights: { ...PUBLIC_RIGHTS },
    };
  } else if (action.capability === 'knowledge.contribution.consent') {
    if (
      !Object.keys(metadata).every((key) => ['contributionId', 'publicRetrieval'].includes(key)) ||
      typeof metadata.contributionId !== 'string' ||
      !UUID.test(metadata.contributionId) ||
      metadata.publicRetrieval !== true
    ) {
      throw failure('INVALID_KNOWLEDGE_ACTION');
    }
    path = `/v1/knowledge/contributions/${encodeURIComponent(metadata.contributionId)}/consent`;
    body = { publicRetrieval: true };
  } else {
    return;
  }
  const response = await fetcher(new URL(path, config.knowledge.origin).href, {
    method: 'POST',
    headers: {
      accept: JSON_TYPE,
      'content-type': JSON_TYPE,
      ...knowledgeHeaders({ config, actor, user, contributor: true }),
      'idempotency-key': idempotencyKey,
    },
    body: JSON.stringify(body),
    redirect: 'error',
    signal: AbortSignal.timeout(config.knowledge.timeoutMs),
  });
  let result;
  try {
    result = await response.json();
  } catch {
    result = undefined;
  }
  if (!response.ok) {
    throw Object.assign(new Error('Knowledge action rejected'), {
      code:
        typeof result?.code === 'string' && /^[A-Za-z0-9_.-]{1,128}$/.test(result.code)
          ? result.code
          : 'KNOWLEDGE_ACTION_REJECTED',
      status: response.status,
    });
  }
  const request = {
    operationId: idempotencyKey,
    operation: action.capability,
    arguments: metadata,
  };
  if (action.capability === 'knowledge.contribution.prepare') {
    const contributionId = result?.contribution?.id;
    if (typeof contributionId !== 'string' || !UUID.test(contributionId)) {
      throw failure('INVALID_KNOWLEDGE_RESPONSE');
    }
    return {
      request,
      result,
      nextAction: {
        capability: 'knowledge.contribution.consent',
        version: '1',
        pendingApproval: true,
        metadata: { contributionId, publicRetrieval: true },
      },
    };
  }
  return { request, result };
};

const platformRead = async ({ actor, config, fetcher, operation, args, session }) => {
  const request = requestOf({ capability: operation, metadata: args }, actor.identityId);
  request.operationId = crypto.randomUUID();
  const response = await fetcher(new URL('/v1/personal/actions', config.platform.origin).href, {
    method: 'POST',
    headers: {
      accept: JSON_TYPE,
      'content-type': JSON_TYPE,
      cookie: `${COOKIE}=${session}`,
      'idempotency-key': request.operationId,
      origin: config.origin,
    },
    body: JSON.stringify(request),
    redirect: 'error',
    signal: AbortSignal.timeout(config.platform.timeoutMs),
  });
  let body;
  try {
    body = await response.json();
  } catch {
    body = undefined;
  }
  if (!response.ok) {
    throw Object.assign(new Error('Platform read rejected'), {
      code:
        typeof body?.code === 'string' && /^[A-Za-z0-9_.-]{1,128}$/.test(body.code)
          ? body.code
          : 'PLATFORM_READ_REJECTED',
      status: response.status,
    });
  }
  return body?.result;
};

const normalize = (value) =>
  String(value ?? '')
    .trim()
    .toLowerCase();
const uniqueTarget = (items, target, fields, code) => {
  const needle = normalize(target);
  const matches = items.filter((item) =>
    fields.some((field) => {
      const text = normalize(item?.[field]);
      return text === needle || (needle.length >= 3 && text.includes(needle));
    }),
  );
  if (matches.length !== 1) {
    throw Object.assign(failure(code), {
      status: matches.length > 1 ? 409 : 404,
      choices: matches.length > 1 ? matches : undefined,
    });
  }
  return matches[0];
};

const documentsIn = (messages) => {
  const documents = [];
  for (const message of messages ?? []) {
    if (message?.role !== 'assistant') continue;
    const result = resultOf(message.content);
    for (const outcome of result?.actionResults ?? []) {
      if (outcome?.capability === 'document.store' && typeof outcome.result?.id === 'string') {
        documents.push(outcome.result);
      }
    }
    if (
      result?.content?.capability === 'document.store' &&
      typeof result.content.result?.id === 'string'
    ) {
      documents.push(result.content.result);
    }
  }
  return documents;
};

const resolvePlatformAction = async ({ action, actor, config, fetcher, messages, session }) => {
  if (
    ['memory.correct', 'memory.revoke'].includes(action.capability) &&
    action.metadata.target !== undefined
  ) {
    const items = await platformRead({
      actor,
      config,
      fetcher,
      operation: 'memory.list',
      args: { limit: 100 },
      session,
    });
    if (
      action.capability === 'memory.revoke' &&
      normalize(action.metadata.target) === 'everything'
    ) {
      return {
        batch: (Array.isArray(items) ? items : []).map((memory) => ({
          ...action,
          metadata: { memoryId: memory.id, expectedVersion: memory.version },
        })),
      };
    }
    const memory = uniqueTarget(
      Array.isArray(items) ? items : [],
      action.metadata.target,
      ['content'],
      'MEMORY_TARGET_AMBIGUOUS',
    );
    const metadata = { ...action.metadata };
    delete metadata.target;
    return {
      ...action,
      metadata: {
        ...metadata,
        memoryId: memory.id,
        expectedVersion: memory.version,
      },
    };
  }
  if (action.capability === 'task.update') {
    const items = await platformRead({
      actor,
      config,
      fetcher,
      operation: 'task.find',
      args: { limit: 100 },
      session,
    });
    const task = uniqueTarget(
      Array.isArray(items) ? items : [],
      action.metadata.target,
      ['title', 'note'],
      'TASK_TARGET_AMBIGUOUS',
    );
    const metadata = { ...action.metadata };
    delete metadata.target;
    return {
      ...action,
      metadata: { ...metadata, taskId: task.id, expectedVersion: task.version },
    };
  }
  if (action.capability === 'document.retrieve' && action.metadata.target !== undefined) {
    const document = uniqueTarget(
      documentsIn(messages),
      action.metadata.target,
      ['name', 'content'],
      'DOCUMENT_TARGET_AMBIGUOUS',
    );
    return { ...action, metadata: { documentId: document.id } };
  }
  if (action.capability === 'memory.save') {
    const response = await fetcher(new URL('/v1/consents', config.platform.origin).href, {
      method: 'POST',
      headers: {
        accept: JSON_TYPE,
        'content-type': JSON_TYPE,
        cookie: `${COOKIE}=${session}`,
        origin: config.origin,
      },
      body: JSON.stringify({ purpose: 'memory_capture' }),
      redirect: 'error',
      signal: AbortSignal.timeout(config.platform.timeoutMs),
    });
    let consent;
    try {
      consent = await response.json();
    } catch {
      consent = undefined;
    }
    if (!response.ok) {
      throw Object.assign(new Error('Memory consent unavailable'), {
        code: 'MEMORY_CONSENT_REQUIRED',
        status: response.status,
      });
    }
    if (
      !UUID.test(consent?.id ?? '') ||
      consent.purpose !== 'memory_capture' ||
      consent.granted !== true
    ) {
      throw failure('INVALID_PLATFORM_RESPONSE');
    }
    return { ...action, metadata: { ...action.metadata, consentId: consent.id } };
  }
  return action;
};

const execute = async ({ action, actor, config, fetcher, messages, session, user }) => {
  if (!session) throw failure('PLATFORM_SESSION_REQUIRED');
  if (!actor || !Array.isArray(actor.scopes)) throw failure('PERSONAL_ACTION_ACTOR_UNAVAILABLE');
  if (!READ_ONLY.has(action.capability) && action.pendingApproval !== true) {
    throw failure('PERSONAL_ACTION_CONFIRMATION_REQUIRED');
  }
  if (
    action.capability === 'knowledge.contribution.prepare' ||
    action.capability === 'knowledge.contribution.consent'
  ) {
    const digest = crypto
      .createHash('sha256')
      .update(`${actor.identityId}\0${action.capability}\0${JSON.stringify(action.metadata)}`)
      .digest();
    digest[6] = (digest[6] & 0x0f) | 0x40;
    digest[8] = (digest[8] & 0x3f) | 0x80;
    const hex = digest.subarray(0, 16).toString('hex');
    const idempotencyKey = `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(
      16,
      20,
    )}-${hex.slice(20)}`;
    return executeKnowledge({ action, actor, config, fetcher, idempotencyKey, user });
  }
  const resolved = await resolvePlatformAction({
    action,
    actor,
    config,
    fetcher,
    messages,
    session,
  });
  if (resolved.batch) {
    const results = [];
    for (const item of resolved.batch) {
      const outcome = await execute({
        action: item,
        actor,
        config,
        fetcher,
        messages,
        session,
        user,
      });
      results.push(outcome.result);
    }
    return {
      request: {
        operationId: crypto.randomUUID(),
        operation: action.capability,
        arguments: action.metadata,
      },
      result: { status: 'succeeded', citations: [], result: results },
    };
  }
  const request = requestOf(resolved, actor.identityId);
  const response = await fetcher(new URL('/v1/personal/actions', config.platform.origin).href, {
    method: 'POST',
    headers: {
      accept: JSON_TYPE,
      'content-type': JSON_TYPE,
      cookie: `${COOKIE}=${session}`,
      'idempotency-key': request.operationId,
      origin: config.origin,
    },
    body: JSON.stringify(request),
    redirect: 'error',
    signal: AbortSignal.timeout(config.platform.timeoutMs),
  });
  let body;
  try {
    body = await response.json();
  } catch {
    body = undefined;
  }
  if (!response.ok) {
    throw Object.assign(new Error('Personal action rejected'), {
      code:
        typeof body?.code === 'string' && /^[A-Za-z0-9_.-]{1,128}$/.test(body.code)
          ? body.code
          : 'PERSONAL_ACTION_REJECTED',
      status: response.status,
    });
  }
  return { request, result: body };
};

module.exports = {
  READ_ONLY,
  DESTRUCTIVE,
  confirmation,
  execute,
  operationOf,
  pendingAction,
  requestOf,
  resultOf,
};
