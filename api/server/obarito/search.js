const JSON_TYPE = 'application/json';
const { knowledgeHeaders } = require('./knowledgeAuth');

const failure = (code, message) => Object.assign(new Error(message ?? code), { code });

const object = (value) => value != null && typeof value === 'object' && !Array.isArray(value);

const text = (value, max = 4000) =>
  typeof value === 'string' && value.trim().length > 0 && value.length <= max
    ? value.trim()
    : undefined;

const uuid = (value) =>
  typeof value === 'string' &&
  /^[0-9a-f]{8}-[0-9a-f]{4}-[17][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value);

const rights = (value) => {
  if (
    !object(value) ||
    typeof value.retrieve !== 'boolean' ||
    typeof value.redistribute !== 'boolean' ||
    typeof value.commercialize !== 'boolean' ||
    typeof value.train !== 'boolean' ||
    typeof value.publicAuthorized !== 'boolean'
  ) {
    throw failure('INVALID_SERVICE_RIGHTS');
  }
  return value;
};

const parseJson = (value, kind) => {
  if (!text(value, 250_000)) throw failure(`INVALID_${kind.toUpperCase()}_COMMAND`);
  let parsed;
  try {
    parsed = JSON.parse(value);
  } catch {
    throw failure(`INVALID_${kind.toUpperCase()}_COMMAND`);
  }
  return parsed;
};

const registration = (value) => {
  const body = parseJson(value, 'registration');
  const label = text(body.label, 200);
  const aliases = body.aliases;
  const language = text(body.language, 35);
  const predicate = text(body.predicate, 200);
  const content = body.value;
  const attribution = text(body.attribution, 1000);
  if (
    text(body.kind, 64) !== 'service' ||
    !label ||
    !Array.isArray(aliases) ||
    aliases.length > 100 ||
    aliases.some((alias) => !text(alias, 200)) ||
    !language ||
    !predicate ||
    !['string', 'number', 'boolean'].includes(typeof content) ||
    !attribution
  ) {
    throw failure('INVALID_REGISTRATION_COMMAND');
  }
  return {
    kind: 'service',
    label,
    aliases,
    language,
    predicate,
    value: content,
    attribution,
    ...(text(body.licenseRef, 500) ? { licenseRef: body.licenseRef.trim() } : {}),
    rights: rights(body.rights),
  };
};

const correction = (value) => {
  const body = parseJson(value, 'correction');
  if (
    !uuid(body.entityId) ||
    !Number.isSafeInteger(body.entityVersion) ||
    body.entityVersion < 1 ||
    !text(body.language, 35) ||
    !text(body.predicate, 200) ||
    !['string', 'number', 'boolean'].includes(typeof body.value) ||
    !text(body.attribution, 1000)
  ) {
    throw failure('INVALID_CORRECTION_COMMAND');
  }
  return {
    entityId: body.entityId,
    entityVersion: body.entityVersion,
    language: body.language.trim(),
    predicate: body.predicate.trim(),
    value: body.value,
    attribution: body.attribution.trim(),
    ...(text(body.licenseRef, 500) ? { licenseRef: body.licenseRef.trim() } : {}),
    rights: rights(body.rights),
    query: text(body.query, 2000),
  };
};

const discovery = (value) => {
  const body = parseJson(value, 'discovery');
  const query = text(body.query, 2000);
  const languages = body.languages ?? [text(body.locale, 35) ?? 'en'];
  if (
    !query ||
    !Array.isArray(languages) ||
    languages.length === 0 ||
    languages.length > 20 ||
    languages.some((language) => !text(language, 35))
  ) {
    throw failure('INVALID_DISCOVERY_COMMAND');
  }
  return {
    query,
    scope: 'tenant',
    languages,
    limit:
      Number.isSafeInteger(body.limit) && body.limit >= 1 && body.limit <= 50 ? body.limit : 10,
    cursor: null,
    filters: object(body.filters) ? body.filters : {},
  };
};

const review = (value) => {
  const body = parseJson(value, 'review');
  if (
    !uuid(body.revisionId) ||
    !/^"\d+"$/.test(body.ifMatch ?? '') ||
    !['approve', 'request_changes', 'reject'].includes(body.decision) ||
    !text(body.note, 4000) ||
    !['private', 'restricted', 'public'].includes(body.audience)
  ) {
    throw failure('INVALID_REVIEW_COMMAND');
  }
  return {
    revisionId: body.revisionId,
    ifMatch: body.ifMatch,
    decision: body.decision,
    note: body.note.trim(),
    audience: body.audience,
    query: text(body.query, 2000),
  };
};

const parseCommand = (value) => {
  const prefixes = [
    ['/obarito service register ', 'register'],
    ['/obarito service correct ', 'correct'],
    ['/obarito service discover ', 'discover'],
    ['/obarito service review ', 'review'],
  ];
  const entry = prefixes.find(([prefix]) => value.trimStart().startsWith(prefix));
  if (!entry) return;
  const [prefix, kind] = entry;
  const body = value.trimStart().slice(prefix.length);
  if (kind === 'register') return { kind, payload: registration(body) };
  if (kind === 'correct') return { kind, payload: correction(body) };
  if (kind === 'review') return { kind, payload: review(body) };
  return { kind, payload: discovery(body) };
};

const call = async ({ fetcher, url, method = 'GET', body, headers = {}, timeoutMs }) => {
  const response = await fetcher(url, {
    method,
    headers: { accept: JSON_TYPE, ...headers },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    redirect: 'error',
    ...(timeoutMs ? { signal: AbortSignal.timeout(timeoutMs) } : {}),
  });
  if (!response.ok) {
    throw failure(`SEARCH_INTELLIGENCE_${response.status}`, 'Search Intelligence request failed');
  }
  return { response, body: await response.json() };
};

const idempotency = () => crypto.randomUUID();

const knowledgeUrl = (config, path) =>
  new URL(`/v1/knowledge${path}`, config.knowledge.origin).href;

const reviewResult = (revision, query, entity) => ({
  schemaVersion: 1,
  kind: 'table',
  id: revision.revisionId ?? revision.id,
  content: {
    columns: ['Field', 'Value'],
    rows: [
      ['Status', revision.state],
      ['Revision', revision.revisionId ?? revision.id],
      ['Contribution', revision.id],
    ],
  },
  citations: [],
  actions: [
    {
      capability: 'knowledge.review',
      version: '1',
      pendingApproval: true,
      metadata: {
        revisionId: revision.revisionId ?? revision.id,
        ifMatch: '"1"',
        query: query ?? undefined,
        ...(entity
          ? {
              entityId: entity.id,
              entityVersion: entity.version,
            }
          : {}),
      },
    },
  ],
  status: 'pending',
});

const registerService = async ({ command, actor, config, fetcher }) => {
  const { payload } = command;
  const key = idempotency();
  const auth = knowledgeHeaders({ config, actor });
  const created = await call({
    fetcher,
    url: knowledgeUrl(config, '/entities'),
    method: 'POST',
    headers: { 'content-type': JSON_TYPE, ...auth, 'idempotency-key': key },
    body: { kind: payload.kind, label: payload.label, aliases: payload.aliases },
    timeoutMs: config.knowledge.timeoutMs,
  });
  const submitted = await call({
    fetcher,
    url: knowledgeUrl(config, '/intake/text'),
    method: 'POST',
    headers: {
      'content-type': JSON_TYPE,
      ...knowledgeHeaders({ config, actor, contributor: true }),
      'idempotency-key': idempotency(),
      'if-match': created.response.headers.get('etag') ?? '',
    },
    body: {
      entityId: created.body.id,
      language: payload.language,
      predicate: payload.predicate,
      value: payload.value,
      attribution: payload.attribution,
      ...(payload.licenseRef ? { licenseRef: payload.licenseRef } : {}),
      rights: payload.rights,
    },
    timeoutMs: config.knowledge.timeoutMs,
  });
  const contribution = submitted.body.contribution ?? submitted.body;
  if (payload.rights.publicAuthorized) {
    await call({
      fetcher,
      url: knowledgeUrl(config, `/contributions/${encodeURIComponent(contribution.id)}/consent`),
      method: 'POST',
      headers: {
        'content-type': JSON_TYPE,
        ...knowledgeHeaders({ config, actor, contributor: true }),
        'idempotency-key': idempotency(),
      },
      body: { publicRetrieval: true, localizations: [] },
      timeoutMs: config.knowledge.timeoutMs,
    });
  }
  const entity = await call({
    fetcher,
    url: knowledgeUrl(config, `/entities/${encodeURIComponent(created.body.id)}`),
    headers: knowledgeHeaders({ config, actor, contributor: true }),
    timeoutMs: config.knowledge.timeoutMs,
  });
  return reviewResult(submitted.body.contribution ?? submitted.body, undefined, entity.body);
};

const correctService = async ({ command, actor, config, fetcher }) => {
  const { payload } = command;
  const submitted = await call({
    fetcher,
    url: knowledgeUrl(config, '/intake/text'),
    method: 'POST',
    headers: {
      'content-type': JSON_TYPE,
      ...knowledgeHeaders({ config, actor, contributor: true }),
      'idempotency-key': idempotency(),
      'if-match': `"${payload.entityVersion}"`,
    },
    body: {
      entityId: payload.entityId,
      language: payload.language,
      predicate: payload.predicate,
      value: payload.value,
      attribution: payload.attribution,
      ...(payload.licenseRef ? { licenseRef: payload.licenseRef } : {}),
      rights: payload.rights,
    },
    timeoutMs: config.knowledge.timeoutMs,
  });
  const contribution = submitted.body.contribution ?? submitted.body;
  if (payload.rights.publicAuthorized) {
    await call({
      fetcher,
      url: knowledgeUrl(config, `/contributions/${encodeURIComponent(contribution.id)}/consent`),
      method: 'POST',
      headers: {
        'content-type': JSON_TYPE,
        ...knowledgeHeaders({ config, actor, contributor: true }),
        'idempotency-key': idempotency(),
      },
      body: { publicRetrieval: true, localizations: [] },
      timeoutMs: config.knowledge.timeoutMs,
    });
  }
  const entity = await call({
    fetcher,
    url: knowledgeUrl(config, `/entities/${encodeURIComponent(payload.entityId)}`),
    headers: knowledgeHeaders({ config, actor, contributor: true }),
    timeoutMs: config.knowledge.timeoutMs,
  });
  return reviewResult(submitted.body.contribution ?? submitted.body, payload.query, entity.body);
};

const reviewService = async ({ command, actor, config, fetcher }) => {
  const { payload } = command;
  if (!actor.scopes?.includes('knowledge:review')) throw failure('KNOWLEDGE_REVIEW_FORBIDDEN');
  const auth = knowledgeHeaders({ config, actor, reviewer: true });
  const approved = await call({
    fetcher,
    url: knowledgeUrl(config, `/revisions/${encodeURIComponent(payload.revisionId)}/reviews`),
    method: 'POST',
    headers: {
      'content-type': JSON_TYPE,
      ...auth,
      'idempotency-key': idempotency(),
      'if-match': payload.ifMatch,
    },
    body: {
      decision: payload.decision,
      note: payload.note,
      audience: payload.audience,
    },
    timeoutMs: config.knowledge.timeoutMs,
  });
  const location = approved.response.headers.get('location');
  if (payload.decision !== 'approve') {
    return {
      payload: undefined,
      publication: {
        publication: {
          id: approved.body.id,
          revisionId: payload.revisionId,
          state: payload.decision === 'reject' ? 'rejected' : 'submitted',
        },
        revision: { id: payload.revisionId },
        sources: [],
        claim: { sourceIds: [] },
      },
    };
  }
  if (!location) throw failure('REVIEW_PUBLICATION_MISSING');
  const publicationId = location.split('/').pop();
  const projection = await call({
    fetcher,
    url: knowledgeUrl(config, `/projections/${encodeURIComponent(publicationId)}`),
    headers: knowledgeHeaders({ config, actor, reviewer: true }),
    timeoutMs: config.knowledge.timeoutMs,
  });
  return { payload: payload.query, publication: projection.body };
};

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const publicationItems = (items, publicationId) =>
  Array.isArray(items) && typeof publicationId === 'string'
    ? items.filter(
        (item) =>
          item?.publicationId === publicationId ||
          item?.citation?.publicationId === publicationId,
      )
    : [];

const PUBLIC_RIGHTS = {
  retrieve: true,
  redistribute: true,
  commercialize: false,
  train: false,
  publicAuthorized: true,
};

/**
 * Publishes a contribution made in conversation to the Living Knowledge Network: the
 * contributor's own words become a cited, publicly discoverable claim attributed to them.
 */
const publishService = async ({ contribution, actor, config, fetcher }) => {
  const headers = {
    'content-type': JSON_TYPE,
    ...knowledgeHeaders({ config, actor, contributor: true }),
  };
  const attribution = `Contributed to OBARITO by ${contribution.contributor}`;
  let created;
  for (const label of [
    contribution.label,
    `${contribution.label.slice(0, 180)} (${crypto.randomUUID().slice(0, 8)})`,
  ]) {
    try {
      created = await call({
        fetcher,
        url: knowledgeUrl(config, '/entities'),
        method: 'POST',
        headers: { ...headers, 'idempotency-key': idempotency() },
        body: { kind: 'service', label, aliases: [] },
        timeoutMs: config.knowledge.timeoutMs,
      });
      break;
    } catch (error) {
      if (error.code !== 'SEARCH_INTELLIGENCE_409') throw error;
    }
  }
  if (!created) throw failure('KNOWLEDGE_ENTITY_CONFLICT');
  const submitted = await call({
    fetcher,
    url: knowledgeUrl(config, '/intake/text'),
    method: 'POST',
    headers: {
      ...headers,
      'idempotency-key': idempotency(),
      'if-match': created.response.headers.get('etag') ?? '"1"',
    },
    body: {
      entityId: created.body.id,
      language: contribution.language,
      predicate: `Contributed by ${contribution.contributor}`,
      value: contribution.content,
      attribution,
      rights: PUBLIC_RIGHTS,
    },
    timeoutMs: config.knowledge.timeoutMs,
  });
  const normalized = submitted.body.contribution ?? submitted.body;
  await call({
    fetcher,
    url: knowledgeUrl(config, `/contributions/${encodeURIComponent(normalized.id)}/consent`),
    method: 'POST',
    headers: {
      ...headers,
      'idempotency-key': idempotency(),
    },
    body: { publicRetrieval: true, localizations: [] },
    timeoutMs: config.knowledge.timeoutMs,
  });
  const revisionId = normalized.revisionId ?? normalized.id;
  const approved = await call({
    fetcher,
    url: knowledgeUrl(config, `/revisions/${encodeURIComponent(revisionId)}/reviews`),
    method: 'POST',
    headers: { ...headers, 'idempotency-key': idempotency(), 'if-match': '"1"' },
    body: {
      decision: 'approve',
      note: 'Published by its contributor through conversation.',
      audience: 'public',
    },
    timeoutMs: config.knowledge.timeoutMs,
  });
  const publicationId = approved.response.headers.get('location')?.split('/').pop();
  return {
    schemaVersion: 1,
    kind: 'text',
    id: publicationId ?? revisionId,
    content: `Published to the Living Knowledge Network as "${created.body.label ?? contribution.label}", credited to ${contribution.contributor}.\n\nAnyone, including guests, can now find it by asking about it. When answers use it, it counts toward your Knowledge Economy.`,
    citations: [],
    actions: [],
    status: 'completed',
  };
};

const searchService = async ({
  query,
  config,
  fetcher,
  session,
  expectedPublicationId,
  timeoutMs = config.platform.timeoutMs,
}) => {
  if (!session && query.scope !== 'public') throw failure('PLATFORM_SESSION_REQUIRED');
  const attempts = config.knowledge.searchProjectionRetries + 1;
  for (let attempt = 0; attempt < attempts; attempt += 1) {
    const found = await call({
      fetcher,
      url: new URL('/v1/search', config.platform.origin).href,
      method: 'POST',
      headers: {
        'content-type': JSON_TYPE,
        ...(session ? { cookie: `obarito_session=${session}` } : {}),
      },
      body: query,
      timeoutMs,
    });
    if (!Array.isArray(found.body?.items)) throw failure('INVALID_SEARCH_RESPONSE');
    if (
      !expectedPublicationId ||
      found.body.items.some((item) => item.publicationId === expectedPublicationId)
    ) {
      return found.body.items;
    }
    if (attempt + 1 < attempts) {
      await sleep(config.knowledge.searchProjectionDelayMs);
    }
  }
  throw failure('SEARCH_PROJECTION_NOT_READY');
};

const lexicalService = async ({ query, config, fetcher, timeoutMs = config.knowledge.discoveryTimeoutMs ?? config.knowledge.timeoutMs }) => {
  const url = new URL('/v1/public/knowledge/search', config.knowledge.origin);
  url.searchParams.set('q', query.query);
  url.searchParams.set('limit', String(Math.min(Math.max(query.limit ?? 10, 1), 50)));
  for (const language of (query.languages ?? []).slice(0, 20)) {
    url.searchParams.append('language', language);
  }
  const found = await call({
    fetcher,
    url: url.href,
    headers: { accept: JSON_TYPE },
    timeoutMs,
  });
  if (!Array.isArray(found.body?.items)) throw failure('INVALID_KNOWLEDGE_SEARCH_RESPONSE');
  return found.body.items;
};

module.exports = {
  correctService,
  lexicalService,
  parseCommand,
  publicationItems,
  publishService,
  registerService,
  reviewService,
  searchService,
};
