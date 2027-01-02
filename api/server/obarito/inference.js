const crypto = require('crypto');
const express = require('express');
const { validateObaritoActions } = require('@librechat/api');
const { requireJwtAuth } = require('~/server/middleware');
const {
  READ_ONLY,
  confirmation,
  execute: executePersonalAction,
  pendingAction,
} = require('./action');
const { isAccount } = require('./auth');
const { COOKIE, sessionValue } = require('./session');
const {
  discoveryQuery,
  historyOf,
  intent,
  languageOf,
  personalContext,
  relevant,
  runOperation,
} = require('./operations');
const {
  correctService,
  lexicalService,
  parseCommand,
  publicationItems,
  registerService,
  reviewService,
  searchService,
} = require('./search');

const JSON_TYPE = 'application/json';
const SSE_TYPE = 'text/event-stream; charset=utf-8';
const RESULT_VERSION = 1;
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-7][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const EVENT_KINDS = new Set(['started', 'text_delta', 'completed', 'failed', 'cancelled']);
const PRIVATE_OPERATIONS = new Set([
  'economy.summary',
  'memory.save',
  'memory.list',
  'memory.forget',
  'memory.correct',
  'task.create',
  'task.update',
  'task.complete',
  'document.store',
  'document.retrieve',
]);
const PUBLIC_RIGHTS = {
  retrieve: true,
  redistribute: true,
  commercialize: false,
  train: false,
  publicAuthorized: true,
};

const safeError = (res, status, code) =>
  res.status(status).json({ error: { code, type: 'about:blank' } });

const locale = (value) => {
  const text = Array.isArray(value) ? value[0] : value;
  if (typeof text !== 'string') return 'en';
  const candidate = text.split(',')[0]?.trim();
  return candidate && /^[A-Za-z]{2,3}(?:-[A-Za-z0-9]{2,8})*$/.test(candidate) ? candidate : 'en';
};

const dataUrl = (value) => {
  if (typeof value !== 'string' || value.length > 2_000_000) return;
  if (!/^data:[a-z0-9.+-]+\/[a-z0-9.+-]+;base64,[A-Za-z0-9+/]*={0,2}$/i.test(value)) return;
  return value;
};

const readContent = (value, role, index) => {
  if (typeof value === 'string') return { content: value, attachments: [] };
  if (!Array.isArray(value) || value.length === 0 || value.length > 32) {
    throw new Error('invalid request');
  }
  const text = [];
  const attachments = [];
  for (const part of value) {
    if (!part || typeof part !== 'object' || Array.isArray(part)) {
      throw new Error('invalid request');
    }
    if (part.type === 'text' && typeof part.text === 'string') {
      text.push(part.text);
      continue;
    }
    if (part.type === 'image_url') {
      const source = part.image_url;
      const url = dataUrl(typeof source === 'string' ? source : source?.url);
      if (!url || !url.startsWith('data:image/')) throw new Error('invalid request');
      const detail = source?.detail;
      if (detail != null && !['auto', 'low', 'high'].includes(detail)) {
        throw new Error('invalid request');
      }
      attachments.push({
        messageIndex: index,
        role,
        type: 'image_url',
        image_url: { url, ...(detail ? { detail } : {}) },
      });
      continue;
    }
    if (part.type === 'input_audio') {
      const source = part.input_audio;
      const data = dataUrl(
        typeof source?.data === 'string'
          ? `data:audio/${source.format ?? 'wav'};base64,${source.data}`
          : undefined,
      );
      if (!data) throw new Error('invalid request');
      attachments.push({
        messageIndex: index,
        role,
        type: 'input_audio',
        input_audio: { format: source.format, data: data.slice(data.indexOf(',') + 1) },
      });
      continue;
    }
    throw new Error('invalid request');
  }
  if (text.length === 0) throw new Error('invalid request');
  return { content: text.join('\n'), attachments };
};

const readRequest = (body, config) => {
  if (!body || body.model !== config.gateway.modelId || !Array.isArray(body.messages)) {
    throw new Error('invalid request');
  }
  if (body.messages.length === 0 || body.messages.length > 200) {
    throw new Error('invalid request');
  }
  const messages = body.messages.map((message, index) => {
    if (!message || !['system', 'user', 'assistant'].includes(message.role)) {
      throw new Error('invalid request');
    }
    const { content, attachments } = readContent(message.content, message.role, index);
    return { role: message.role, content, attachments };
  });
  const source = JSON.stringify(messages.map(({ role, content }) => ({ role, content })));
  if (source.length > config.gateway.maxContextChars) {
    throw new Error('invalid request');
  }
  const attachments = messages.flatMap((message) => message.attachments);
  if (
    attachments.length > 16 ||
    Buffer.byteLength(JSON.stringify(attachments), 'utf8') > config.gateway.maxStreamBytes
  ) {
    throw new Error('invalid request');
  }
  const normalized = messages.map(({ role, content }) => ({ role, content }));
  const requested = Number(body.max_tokens);
  const maxOutputTokens =
    Number.isSafeInteger(requested) && requested > 0
      ? Math.min(requested, config.gateway.maxOutputTokens)
      : config.gateway.maxOutputTokens;
  const text = [...messages].reverse().find((message) => message.role === 'user')?.content;
  if (!text) throw new Error('invalid request');
  return {
    text,
    messages: normalized,
    maxOutputTokens,
    stream: body.stream === true,
    history: historyOf(normalized),
    ...(attachments.length ? { attachments } : {}),
  };
};

const buildRun = ({ actor, config, request, language }) => {
  const scopes = actor?.scopes;
  if (!Array.isArray(scopes) || !scopes.includes('inference:answer')) {
    return;
  }
  return {
    schemaVersion: '1.0.0',
    runId: crypto.randomUUID(),
    role: 'generation',
    purpose: 'answer',
    actor: {
      subjectId: actor.identityId,
      tenantId: actor.tenantId,
      scopes,
    },
    locale: locale(language),
    input: {
      text: request.prompt ?? request.text,
      evidence: request.evidence ?? [],
      ...(request.attachments?.length ? { attachments: request.attachments } : {}),
    },
    requiresEvidence: (request.evidence?.length ?? 0) > 0,
    budget: {
      maxInputTokens: config.gateway.maxInputTokens,
      maxOutputTokens: request.maxOutputTokens,
      maxCostMinorUnits: config.gateway.maxCostMinorUnits,
      outputTokenEstimate: request.maxOutputTokens,
    },
  };
};

const authorizeInference = async ({ actor, config, fetcher, req }) => {
  if (!Array.isArray(actor?.scopes) || !actor.scopes.includes('inference:answer')) {
    return { permitted: false, status: 503, code: 'INFERENCE_SCOPE_UNAVAILABLE' };
  }
  const session = sessionValue(req);
  if (!session) return { permitted: false, status: 401, code: 'PLATFORM_SESSION_REQUIRED' };
  const headers = {
    accept: JSON_TYPE,
    'content-type': JSON_TYPE,
    cookie: `${COOKIE}=${session}`,
    origin: config.origin,
  };
  let grant;
  try {
    const created = await fetcher(config.platform.grantsUrl, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        audience: 'experience',
        scope: 'inference:answer',
        expiresInSeconds: 60,
      }),
      redirect: 'error',
      signal: AbortSignal.timeout(config.platform.timeoutMs),
    });
    if (!created.ok) {
      return {
        permitted: false,
        status: created.status === 403 ? 403 : 503,
        code: created.status === 403 ? 'INFERENCE_NOT_ENTITLED' : 'PLATFORM_UNAVAILABLE',
      };
    }
    grant = await created.json();
    if (
      !grant ||
      typeof grant.id !== 'string' ||
      grant.audience !== 'experience' ||
      grant.scope !== 'inference:answer' ||
      grant.actorId !== actor.identityId ||
      grant.tenantId !== actor.tenantId ||
      typeof grant.sessionId !== 'string'
    ) {
      return { permitted: false, status: 502, code: 'PLATFORM_GRANT_INVALID' };
    }
    const verified = await fetcher(
      `${config.platform.grantsUrl}/${encodeURIComponent(grant.id)}/verify`,
      {
        method: 'POST',
        headers,
        body: '{}',
        redirect: 'error',
        signal: AbortSignal.timeout(config.platform.timeoutMs),
      },
    );
    if (!verified.ok) {
      await revokeGrant({
        authorization: { permitted: true, grant, session, headers },
        config,
        fetcher,
      });
      return {
        permitted: false,
        status: verified.status === 401 ? 401 : 403,
        code: verified.status === 401 ? 'PLATFORM_SESSION_REQUIRED' : 'INFERENCE_NOT_ENTITLED',
      };
    }
    const permission = await verified.json();
    if (
      permission?.permitted !== true ||
      permission.grantId !== grant.id ||
      permission.audience !== 'experience' ||
      permission.scope !== 'inference:answer' ||
      permission.actorId !== actor.identityId ||
      permission.tenantId !== actor.tenantId ||
      permission.sessionId !== grant.sessionId
    ) {
      await revokeGrant({
        authorization: { permitted: true, grant, session, headers },
        config,
        fetcher,
      });
      return { permitted: false, status: 403, code: 'INFERENCE_NOT_ENTITLED' };
    }
    return { permitted: true, grant, session, headers };
  } catch {
    if (grant?.id) {
      await revokeGrant({
        authorization: { permitted: true, grant, session, headers },
        config,
        fetcher,
      });
    }
    return { permitted: false, status: 503, code: 'PLATFORM_UNAVAILABLE' };
  }
};

const revokeGrant = async ({ authorization, config, fetcher }) => {
  if (!authorization?.permitted || !authorization.grant?.id) return;
  try {
    await fetcher(`${config.platform.grantsUrl}/${encodeURIComponent(authorization.grant.id)}`, {
      method: 'DELETE',
      headers: {
        accept: JSON_TYPE,
        cookie: `${COOKIE}=${authorization.session}`,
        origin: config.origin,
      },
      redirect: 'error',
      signal: AbortSignal.timeout(config.platform.timeoutMs),
    });
  } catch {
    return;
  }
};

const sourceIdOf = (item) => {
  if (typeof item?.citation?.sourceId === 'string') return item.citation.sourceId;
  return typeof item?.sourceId === 'string' ? item.sourceId : undefined;
};
const revisionIdOf = (item) => {
  if (typeof item?.revisionId === 'string') return item.revisionId;
  return typeof item?.citation?.revisionId === 'string' ? item.citation.revisionId : undefined;
};
const publicationIdOf = (item) =>
  typeof item?.publicationId === 'string' ? item.publicationId : item?.citation?.publicationId;
const sourceIdsOf = (item) => {
  const values = item?.sourceIds ?? item?.citation?.sourceIds;
  return Array.isArray(values) ? values : [];
};
const claimTextOf = (item) => {
  if (typeof item?.snippet === 'string' && item.snippet.length > 0) return item.snippet;
  return typeof item?.localized?.claimValue === 'string' ? item.localized.claimValue : '';
};
const evidenceTextOf = (item) =>
  [item?.title, claimTextOf(item)]
    .filter((value) => typeof value === 'string' && value.length > 0)
    .join('\n')
    .trim();

const validResult = (body, runId, config, searchItems = [], actor) => {
  if (
    !body ||
    body.schemaVersion !== '1.0.0' ||
    body.runId !== runId ||
    body.status !== 'completed' ||
    !body.model ||
    typeof body.model.manifestId !== 'string' ||
    body.model.manifestId.length === 0 ||
    typeof body.model.digest !== 'string' ||
    typeof body.model.version !== 'string' ||
    typeof body.model.kind !== 'string' ||
    typeof body.model.evaluationStatus !== 'string' ||
    body.model.manifestId !== config.gateway.modelId ||
    body.model.digest !== config.gateway.modelDigest ||
    body.model.manifestId !== body.model.manifestId.trim() ||
    body.proposal?.kind !== 'text' ||
    typeof body.proposal?.content !== 'string' ||
    !Array.isArray(body.proposal?.citations) ||
    !Array.isArray(body.proposal?.actions) ||
    !body.proposal.citations.every(
      (citation) =>
        citation &&
        typeof citation.sourceId === 'string' &&
        typeof citation.revisionId === 'string',
    )
  ) {
    return;
  }
  const actions = validateObaritoActions(body.proposal.actions, {
    account: Boolean(actor && ['password', 'oidc', 'passkey'].includes(actor.kind)),
    scopes: Array.isArray(actor?.scopes) ? actor.scopes : [],
  });
  if (!actions) return;
  return {
    schemaVersion: RESULT_VERSION,
    kind: 'text',
    id: body.runId,
    content: body.proposal.content,
    citations: body.proposal.citations.map((citation) => {
      const hit = searchItems.find(
        (item) =>
          sourceIdOf(item) === citation.sourceId && revisionIdOf(item) === citation.revisionId,
      );
      return citationOf(hit, citation.sourceId, citation.revisionId);
    }),
    actions,
    status: 'completed',
  };
};

const CONTRIBUTOR = /^Contributed by (.{1,200}?):\s/;

const citationOf = (hit, sourceId, revisionId) => {
  const contributor = claimTextOf(hit).match(CONTRIBUTOR)?.[1];
  return {
    ...hit?.citation,
    sourceId,
    revisionId,
    ...(publicationIdOf(hit) ? { publicationId: publicationIdOf(hit) } : {}),
    ...(Number.isSafeInteger(hit?.citation?.entityVersion) &&
    hit.citation.entityVersion > 0
      ? { entityVersion: hit.citation.entityVersion }
      : {}),
    ...(hit?.observedAt ? { observedAt: hit.observedAt } : {}),
    ...(hit?.verificationStatus ? { verificationStatus: hit.verificationStatus } : {}),
    ...(hit?.qualityStatus ? { qualityStatus: hit.qualityStatus } : {}),
    ...(contributor ? { attribution: `Contributed by ${contributor}` } : {}),
  };
};

/**
 * Records that an answer used published knowledge, through the existing Knowledge Economy:
 * Platform decides eligibility (self-use is excluded) and deduplicates per reader, document
 * and day. Failures never affect the answer.
 */
const recordUtilization = async ({ config, fetcher, session, result, searchItems = [] }) => {
  if (!session || !result.citations.length) return;
  const day = new Date().toISOString().slice(0, 10);
  const occurredAt = `${day}T00:00:00.000Z`;
  const token = (label, value) =>
    `${label}-${crypto.createHash('sha256').update(value).digest('hex').slice(0, 64)}`;
  const cited = [
    ...new Map(
      searchItems
        .filter((item) => {
          const revisionId = revisionIdOf(item);
          const publicationId = publicationIdOf(item);
          const sourceIds = sourceIdsOf(item);
          return (
            result.citations.some((citation) => citation.revisionId === revisionId) &&
            UUID_PATTERN.test(publicationId ?? '') &&
            UUID_PATTERN.test(revisionId ?? '') &&
            sourceIds.length > 0 &&
            sourceIds.every((id) => UUID_PATTERN.test(id))
          );
        })
        .map((item) => [
          `${publicationIdOf(item)}\0${revisionIdOf(item)}\0${sourceIdsOf(item).join('\0')}`,
          item,
        ]),
    ).values(),
  ];
  await Promise.all(
    cited.map((item) => {
      const publicationId = publicationIdOf(item);
      const revisionId = revisionIdOf(item);
      const sourceIds = [...new Set(sourceIdsOf(item))];
      const evidenceId = token(
        'evidence',
        `${result.id}\0${publicationId}\0${revisionId}\0${result.content}`,
      );
      const effectKey = token('answer', `${day}\0${result.id}\0${publicationId}\0${revisionId}`);
      const body = {
        publicationId,
        revisionId,
        sourceIds,
        evidenceId,
        effectKey,
        operation: 'answer',
        ...(UUID_PATTERN.test(result.id) ? { queryId: result.id } : {}),
        occurredAt,
      };
      const idempotencyKey = token(
        'knowledge-use',
        `${publicationId}\0${revisionId}\0${sourceIds.join('\0')}\0${evidenceId}\0${effectKey}`,
      );
      return fetcher(new URL('/v1/contributor/knowledge-use', config.platform.origin).href, {
        method: 'POST',
        headers: {
          accept: JSON_TYPE,
          'content-type': JSON_TYPE,
          cookie: `${COOKIE}=${session}`,
          origin: config.origin,
          'idempotency-key': idempotencyKey,
        },
        body: JSON.stringify(body),
        redirect: 'error',
        signal: AbortSignal.timeout(config.platform.timeoutMs),
      }).catch(() => undefined);
    }),
  );
};

const readEvents = async (
  response,
  expectedRunId,
  state = { seq: -1, eventId: undefined },
  maxBytes = 2 * 1024 * 1024,
) => {
  if (!response.body) throw new Error('missing stream');
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  let terminal;
  let invalid = false;
  let bytes = 0;
  const apply = (line) => {
    const envelope = JSON.parse(line.slice('data:'.length).trim());
    if (
      envelope?.runId !== expectedRunId ||
      !Number.isSafeInteger(envelope.seq) ||
      envelope.seq <= state.seq ||
      typeof envelope.eventId !== 'string' ||
      envelope.schemaVersion !== '1.0.0' ||
      !EVENT_KINDS.has(envelope.kind) ||
      Number.isNaN(Date.parse(envelope.at))
    ) {
      invalid = true;
      return;
    }
    state.seq = envelope.seq;
    state.eventId = envelope.eventId;
    if (
      envelope.kind === 'completed' ||
      envelope.kind === 'failed' ||
      envelope.kind === 'cancelled'
    ) {
      terminal = envelope;
    }
  };
  while (!terminal && !invalid) {
    const { value, done } = await reader.read();
    if (done) break;
    bytes += value?.byteLength ?? 0;
    if (bytes > maxBytes) {
      invalid = true;
      break;
    }
    buffer += decoder.decode(value, { stream: true });
    const frames = buffer.split(/\r?\n\r?\n/);
    buffer = frames.pop() ?? '';
    for (const frame of frames) {
      const line = frame.split(/\r?\n/).find((entry) => entry.startsWith('data:'));
      if (!line) continue;
      apply(line);
      if (terminal || invalid) break;
    }
  }
  if (invalid) throw new Error('invalid event stream');
  return { state, terminal };
};

const recoverRun = async ({ config, fetcher, runId, state }) => {
  const events = await fetcher(
    new URL(`/v1/runs/${encodeURIComponent(runId)}/events`, config.gateway.origin).href,
    {
      headers: {
        accept: SSE_TYPE,
        ...(state.eventId ? { 'last-event-id': state.eventId } : {}),
      },
      redirect: 'error',
      signal: AbortSignal.timeout(config.gateway.timeoutMs),
    },
  );
  if (events.ok && events.headers.get('content-type')?.includes('text/event-stream')) {
    const replay = await readEvents(events, runId, state, config.gateway.maxStreamBytes);
    if (replay.terminal) return replay.terminal;
  }
  const current = await fetcher(
    new URL(`/v1/runs/${encodeURIComponent(runId)}`, config.gateway.origin).href,
    {
      headers: { accept: JSON_TYPE },
      redirect: 'error',
      signal: AbortSignal.timeout(config.gateway.timeoutMs),
    },
  );
  if (!current.ok) throw new Error('run recovery failed');
  const body = await current.json();
  const payload = body?.status === 'completed' && body.result ? body.result : body;
  return { runId, kind: body?.status, payload };
};

const marker = (result) =>
  `\n\n<!--OBARITO_RESULT:${Buffer.from(JSON.stringify(result), 'utf8').toString('base64url')}-->`;

const completion = (body, result) => ({
  id: `obarito-${body.runId}`,
  object: 'chat.completion',
  created: Math.floor(Date.now() / 1000),
  model: body.model.manifestId,
  choices: [
    {
      index: 0,
      message: { role: 'assistant', content: marker(result) },
      finish_reason: 'stop',
    },
  ],
  usage: {
    prompt_tokens: body.usage?.inputTokens ?? 0,
    completion_tokens: body.usage?.outputTokens ?? 0,
    total_tokens: (body.usage?.inputTokens ?? 0) + (body.usage?.outputTokens ?? 0),
  },
});

const actionResult = (action, response) => ({
  schemaVersion: RESULT_VERSION,
  kind: 'approval',
  id: crypto.randomUUID(),
  content: {
    capability: action.capability,
    operationId: response.request.operationId,
    status: response.nextAction ? 'pending_consent' : (response.result?.status ?? 'succeeded'),
    ...(response.result?.revision !== undefined ? { revision: response.result.revision } : {}),
    result: response.result?.result ?? response.result,
  },
  citations: response.result?.citations ?? [],
  actions: response.nextAction ? [response.nextAction] : [],
  status: response.nextAction ? 'pending' : 'completed',
});

const cancelledResult = (action) => ({
  schemaVersion: RESULT_VERSION,
  kind: 'approval',
  id: crypto.randomUUID(),
  content: {
    capability: action.capability,
    status: 'cancelled',
  },
  citations: [],
  actions: [],
  status: 'cancelled',
});

const directCompletion = (result, stream) => {
  const id = `obarito-command-${crypto.randomUUID()}`;
  if (stream) {
    return `${chunk(id, marker(result))}${chunk(id, undefined, 'stop')}data: [DONE]\n\n`;
  }
  return {
    id,
    object: 'chat.completion',
    created: Math.floor(Date.now() / 1000),
    model: 'OBARITO',
    choices: [
      {
        index: 0,
        message: { role: 'assistant', content: marker(result) },
        finish_reason: 'stop',
      },
    ],
  };
};

const evidenceFrom = (items) =>
  items
    .map((item) => {
      const sourceId = sourceIdOf(item);
      const revisionId = revisionIdOf(item);
      if (typeof sourceId !== 'string' || typeof revisionId !== 'string') return;
      return {
        sourceId,
        revisionId,
        authorization: 'allowed',
        text: evidenceTextOf(item),
      };
    })
    .filter(Boolean);

const chunk = (id, content, finish = null) =>
  `data: ${JSON.stringify({
    id: `obarito-${id}`,
    object: 'chat.completion.chunk',
    created: Math.floor(Date.now() / 1000),
    model: id,
    choices: [
      {
        index: 0,
        delta: content == null ? {} : { content },
        finish_reason: finish,
      },
    ],
  })}\n\n`;

const createInferenceRouter = ({ config, fetcher = fetch } = {}) => {
  if (!config) throw new Error('OBARITO inference adapter requires config');
  const router = express.Router();

  router.get('/v1/status', requireJwtAuth, async (req, res) => {
    if (!req.obaritoActor?.scopes?.includes('inference:answer')) {
      return res.status(503).json({ ready: false, code: 'INFERENCE_SCOPE_UNAVAILABLE' });
    }
    let upstream;
    try {
      upstream = await fetcher(new URL('/health/ready', config.gateway.origin).href, {
        headers: { accept: JSON_TYPE },
        redirect: 'error',
        signal: AbortSignal.timeout(config.gateway.timeoutMs),
      });
    } catch {
      return res.status(503).json({ ready: false, code: 'INFERENCE_UNAVAILABLE' });
    }
    return res.status(upstream.ok ? 200 : 503).json({
      ready: upstream.ok,
      ...(upstream.ok ? {} : { code: 'INFERENCE_UNAVAILABLE' }),
    });
  });

  router.post('/v1/chat/completions', requireJwtAuth, async (req, res) => {
    let request;
    try {
      request = readRequest(req.body, config);
    } catch {
      return safeError(res, 400, 'INVALID_INFERENCE_REQUEST');
    }
    let command;
    try {
      command = parseCommand(request.text);
    } catch (error) {
      return safeError(res, 400, error.code ?? 'INVALID_COMMAND');
    }

    const pending = pendingAction(request.messages);
    const decision = confirmation(request.text);
    if (pending && decision) {
      let result = cancelledResult(pending);
      if (decision === 'confirmed') {
        if (!isAccount(req)) return safeError(res, 401, 'PLATFORM_ACCOUNT_REQUIRED');
        const session = sessionValue(req);
        if (!session) return safeError(res, 401, 'PLATFORM_SESSION_REQUIRED');
        try {
          const response = await executePersonalAction({
            action: pending,
            actor: req.obaritoActor,
            config,
            fetcher,
            messages: request.messages,
            session,
            user: req.user,
          });
          result = actionResult(pending, response);
        } catch (error) {
          const status = [403, 404, 409, 412, 422, 428].includes(error.status) ? error.status : 503;
          return safeError(res, status, error.code ?? 'PERSONAL_ACTION_REJECTED');
        }
      }
      const output = directCompletion(result, request.stream);
      if (!request.stream) return res.status(200).json(output);
      res.status(200).type(SSE_TYPE);
      return res.end(output);
    }

    const operation = command ? undefined : intent(request.text);
    if (operation?.kind === 'knowledge.publish') {
      const actor = req.obaritoActor;
      let result;
      if (!actor || actor.kind === 'guest') {
        result = {
          schemaVersion: RESULT_VERSION,
          kind: 'text',
          id: crypto.randomUUID(),
          content:
            'To publish knowledge under your name and earn from it in the Knowledge Economy, sign in or create an account first. You can keep asking questions as a guest.',
          actions: [],
          status: 'completed',
        };
      } else {
        result = {
          schemaVersion: RESULT_VERSION,
          kind: 'text',
          id: crypto.randomUUID(),
          content:
            'Review this contribution before continuing. Nothing is public yet; preparing, reviewing, granting public consent, and publishing remain separate actions.',
          citations: [],
          actions: [
            {
              capability: 'knowledge.contribution.prepare',
              version: '1',
              pendingApproval: true,
              metadata: {
                kind: 'service',
                label: operation.label,
                aliases: [],
                language: languageOf(req.get('accept-language'), operation.content),
                predicate: 'Conversational contribution',
                value: operation.content,
                attribution: `Contributed to OBARITO by ${actor.displayName}`,
                rights: PUBLIC_RIGHTS,
              },
            },
          ],
          status: 'pending',
        };
      }
      const output = directCompletion(result, request.stream);
      if (!request.stream) return res.status(200).json(output);
      res.status(200).type(SSE_TYPE);
      return res.end(output);
    }
    if (operation && operation.kind !== 'knowledge.discover') {
      if (PRIVATE_OPERATIONS.has(operation.kind) && !isAccount(req)) {
        const result = {
          schemaVersion: RESULT_VERSION,
          kind: 'text',
          id: crypto.randomUUID(),
          content:
            'Sign in or create an account to use private Workspace, memory, or Knowledge Economy features. You can keep chatting as a guest.',
          actions: [],
          status: 'completed',
        };
        const output = directCompletion(result, request.stream);
        if (!request.stream) return res.status(200).json(output);
        res.status(200).type(SSE_TYPE);
        return res.end(output);
      }
      const proposedAction = {
        'memory.save': () => ({
          capability: 'memory.save',
          metadata: { kind: operation.memoryKind, content: operation.content },
        }),
        'memory.forget': () => ({
          capability: 'memory.revoke',
          metadata: { target: 'everything' },
        }),
        'memory.correct': () => ({
          capability: 'memory.correct',
          metadata: {
            target: operation.target,
            content: operation.content,
            reason: operation.reason,
          },
        }),
        'task.create': () => ({
          capability: 'task.create',
          metadata: { title: operation.title, note: operation.note },
        }),
        'task.update': () => ({
          capability: 'task.update',
          metadata: {
            target: operation.target,
            ...(operation.title ? { title: operation.title } : {}),
            ...(operation.note !== undefined ? { note: operation.note } : {}),
            ...(operation.state ? { state: operation.state } : {}),
          },
        }),
        'task.complete': () => ({
          capability: 'task.update',
          metadata: { target: operation.target, state: 'completed' },
        }),
        'document.store': () => ({
          capability: 'document.store',
          metadata: {
            name: operation.name,
            mediaType: 'text/markdown',
            content: operation.content,
            provenance: { kind: 'direct' },
          },
        }),
        'document.retrieve': () => ({
          capability: 'document.retrieve',
          metadata: { target: operation.target },
        }),
      }[operation.kind];
      if (proposedAction) {
        const action = proposedAction();
        if (READ_ONLY.has(action.capability)) {
          const session = sessionValue(req);
          if (!session) return safeError(res, 401, 'PLATFORM_SESSION_REQUIRED');
          try {
            const response = await executePersonalAction({
              action: { ...action, version: '1', pendingApproval: false },
              actor: req.obaritoActor,
              config,
              fetcher,
              messages: request.messages,
              session,
              user: req.user,
            });
            const result = actionResult(action, response);
            const output = directCompletion(result, request.stream);
            if (!request.stream) return res.status(200).json(output);
            res.status(200).type(SSE_TYPE);
            return res.end(output);
          } catch (error) {
            const status = [403, 404, 409, 412, 422, 428].includes(error.status)
              ? error.status
              : 503;
            return safeError(res, status, error.code ?? 'PERSONAL_ACTION_REJECTED');
          }
        }
        const result = {
          schemaVersion: RESULT_VERSION,
          kind: 'approval',
          id: crypto.randomUUID(),
          content: action,
          citations: [],
          actions: [{ ...action, version: '1', pendingApproval: true }],
          status: 'pending',
        };
        const output = directCompletion(result, request.stream);
        if (!request.stream) return res.status(200).json(output);
        res.status(200).type(SSE_TYPE);
        return res.end(output);
      }
      const session = sessionValue(req);
      if (!session) return safeError(res, 401, 'PLATFORM_SESSION_REQUIRED');
      try {
        const result = await runOperation({
          operation,
          config,
          fetcher,
          session,
          userId: req.user?.id,
        });
        const output = directCompletion(result, request.stream);
        if (!request.stream) return res.status(200).json(output);
        res.status(200).type(SSE_TYPE);
        return res.end(output);
      } catch (error) {
        return safeError(res, 503, error.code ?? 'PERSONAL_OPERATION_FAILED');
      }
    }
    if (!command) {
      const session = sessionValue(req);
      const query = discoveryQuery(operation?.query ?? request.text);
      if (query) {
        try {
          const found = await searchService({
            query,
            config,
            fetcher,
            session,
            timeoutMs: config.knowledge.discoveryTimeoutMs,
          });
          const searchItems = relevant(found);
          request.searchItems = searchItems;
          request.evidence = evidenceFrom(searchItems);
        } catch {
          try {
            const found = await lexicalService({
              query,
              config,
              fetcher,
              timeoutMs: config.knowledge.discoveryTimeoutMs,
            });
            const searchItems = relevant(found);
            request.searchItems = searchItems;
            request.evidence = evidenceFrom(searchItems);
          } catch {
            request.searchItems = [];
            request.evidence = [];
          }
        }
      }
      if (session) {
        const context = await personalContext({
          config,
          fetcher,
          session,
          history: request.history,
          includeMemory: isAccount(req),
        });
        if (context) request.prompt = `${context}\n\nCurrent message:\n${request.text}`;
      }
    }

    if (command?.kind === 'register') {
      if (!isAccount(req)) return safeError(res, 401, 'PLATFORM_ACCOUNT_REQUIRED');
      try {
        const result = await registerService({
          command,
          actor: req.obaritoActor,
          config,
          fetcher,
        });
        const output = directCompletion(result, request.stream);
        if (!request.stream) return res.status(200).json(output);
        res.status(200).type(SSE_TYPE);
        return res.end(output);
      } catch (error) {
        return safeError(res, 503, error.code ?? 'SERVICE_REGISTRATION_FAILED');
      }
    }

    if (command?.kind === 'correct') {
      if (!isAccount(req)) return safeError(res, 401, 'PLATFORM_ACCOUNT_REQUIRED');
      try {
        const result = await correctService({
          command,
          actor: req.obaritoActor,
          config,
          fetcher,
        });
        const output = directCompletion(result, request.stream);
        if (!request.stream) return res.status(200).json(output);
        res.status(200).type(SSE_TYPE);
        return res.end(output);
      } catch (error) {
        return safeError(res, 503, error.code ?? 'SERVICE_CORRECTION_FAILED');
      }
    }

    if (command?.kind === 'review') {
      if (!isAccount(req)) return safeError(res, 401, 'PLATFORM_ACCOUNT_REQUIRED');
      try {
        const reviewed = await reviewService({
          command,
          actor: req.obaritoActor,
          config,
          fetcher,
        });
        if (!reviewed.payload) {
          const result = {
            schemaVersion: 1,
            kind: 'table',
            id: reviewed.publication.publication.id,
            content: {
              columns: ['Field', 'Value'],
              rows: [
                ['Status', reviewed.publication.publication.state],
                ['Publication', reviewed.publication.publication.id],
                ['Revision', reviewed.publication.publication.revisionId],
              ],
            },
            citations: [
              {
                sourceId: reviewed.publication.sources[0]?.id,
                revisionId: reviewed.publication.revision.id,
              },
            ].filter((citation) => citation.sourceId),
            actions: [],
            status: reviewed.publication.publication.state,
          };
          const output = directCompletion(result, request.stream);
          if (!request.stream) return res.status(200).json(output);
          res.status(200).type(SSE_TYPE);
          return res.end(output);
        }
        request.text = reviewed.payload;
        const searchItems = await searchService({
          query: {
            query: reviewed.payload,
            scope: command.payload.audience === 'public' ? 'public' : 'tenant',
            languages: ['en'],
            limit: 10,
            cursor: null,
            filters: {},
          },
          config,
          fetcher,
          session: sessionValue(req),
          expectedPublicationId: reviewed.publication?.publication?.id,
        });
        const exactItems = publicationItems(
          searchItems,
          reviewed.publication?.publication?.id,
        );
        if (exactItems.length === 0) {
          return safeError(res, 404, 'SERVICE_DISCOVERY_EMPTY');
        }
        const entityVersion =
          reviewed.publication?.entity?.version ??
          reviewed.publication?.publication?.entity?.version;
        request.searchItems =
          Number.isSafeInteger(entityVersion) && entityVersion > 0
            ? exactItems.map((item) =>
                publicationIdOf(item) === reviewed.publication?.publication?.id
                  ? {
                      ...item,
                      citation: { ...item.citation, entityVersion },
                    }
                  : item,
              )
            : exactItems;
        request.evidence = evidenceFrom(searchItems);
        if (request.evidence.length === 0) {
          return safeError(res, 404, 'SERVICE_DISCOVERY_EMPTY');
        }
      } catch (error) {
        return safeError(
          res,
          error.code === 'KNOWLEDGE_REVIEW_FORBIDDEN' ? 403 : 503,
          error.code ?? 'SERVICE_REVIEW_FAILED',
        );
      }
    } else if (command?.kind === 'discover') {
      if (!isAccount(req) && command.payload.scope !== 'public') {
        return safeError(res, 403, 'PLATFORM_ACCOUNT_REQUIRED');
      }
      try {
        request.text = command.payload.query;
        const searchItems = await searchService({
          query: command.payload,
          config,
          fetcher,
          session: sessionValue(req),
        });
        request.searchItems = searchItems;
        request.evidence = evidenceFrom(searchItems);
        if (request.evidence.length === 0) {
          return safeError(res, 404, 'SERVICE_DISCOVERY_EMPTY');
        }
      } catch (error) {
        return safeError(res, 503, error.code ?? 'SERVICE_DISCOVERY_FAILED');
      }
    }
    const run = buildRun({
      actor: req.obaritoActor,
      config,
      request,
      language: req.get('accept-language'),
    });
    if (!run) return safeError(res, 503, 'INFERENCE_SCOPE_UNAVAILABLE');
    const authorization = await authorizeInference({
      actor: req.obaritoActor,
      config,
      fetcher,
      req,
    });
    if (!authorization.permitted) {
      return safeError(res, authorization.status, authorization.code);
    }
    let cleaned = false;
    const cleanup = () => {
      if (cleaned) return;
      cleaned = true;
      void revokeGrant({ authorization, config, fetcher });
    };
    res.once('finish', cleanup);
    res.once('close', cleanup);

    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), config.gateway.timeoutMs);
    req.on('close', () => {
      if (res.writableEnded) return;
      controller.abort();
      void fetcher(
        new URL(`/v1/runs/${encodeURIComponent(run.runId)}/stop`, config.gateway.origin).href,
        {
          method: 'POST',
          headers: { accept: JSON_TYPE },
          redirect: 'error',
          signal: AbortSignal.timeout(config.gateway.timeoutMs),
        },
      ).catch(() => undefined);
    });
    let upstream;
    try {
      upstream = await fetcher(config.gateway.runUrl, {
        method: 'POST',
        headers: {
          accept: request.stream ? SSE_TYPE : JSON_TYPE,
          'content-type': JSON_TYPE,
        },
        body: JSON.stringify(run),
        redirect: 'error',
        signal: controller.signal,
      });
    } catch (error) {
      if (error?.name === 'AbortError') return safeError(res, 504, 'INFERENCE_TIMEOUT');
      return safeError(res, 503, 'INFERENCE_UNAVAILABLE');
    } finally {
      clearTimeout(timeout);
    }

    if (!upstream.ok) {
      let status = 502;
      if (upstream.status === 503) status = 503;
      else if (upstream.status === 429) status = 429;
      return safeError(
        res,
        status,
        upstream.status === 503 ? 'INFERENCE_UNAVAILABLE' : 'INFERENCE_REJECTED',
      );
    }

    let body;
    const state = { seq: -1, eventId: undefined };
    if (request.stream) {
      let terminal;
      try {
        ({ terminal } = await readEvents(
          upstream,
          run.runId,
          state,
          config.gateway.maxStreamBytes,
        ));
        if (!terminal) {
          terminal = await recoverRun({ config, fetcher, runId: run.runId, state });
        }
      } catch {
        try {
          terminal = await recoverRun({ config, fetcher, runId: run.runId, state });
        } catch {
          return safeError(res, 502, 'INFERENCE_RECOVERY_FAILED');
        }
      }
      if (terminal.kind !== 'completed') {
        if (terminal.kind === 'cancelled') {
          return safeError(res, 499, 'INFERENCE_CANCELLED');
        }
        return safeError(res, 502, 'INFERENCE_FAILED');
      }
      body = terminal.payload;
    } else {
      try {
        const source = await upstream.text();
        if (new TextEncoder().encode(source).byteLength > config.gateway.maxStreamBytes) {
          return safeError(res, 502, 'INVALID_INFERENCE_RESPONSE');
        }
        body = JSON.parse(source);
      } catch {
        return safeError(res, 502, 'INVALID_INFERENCE_RESPONSE');
      }
    }
    const result = validResult(body, run.runId, config, request.searchItems, req.obaritoActor);
    if (!result) return safeError(res, 502, 'INVALID_INFERENCE_RESPONSE');
    const immediate = result.actions.filter((action) => READ_ONLY.has(action.capability));
    if (immediate.length > 0) {
      const session = sessionValue(req);
      if (!session || !isAccount(req)) {
        return safeError(res, 401, 'PLATFORM_SESSION_REQUIRED');
      }
      try {
        const outcomes = await Promise.all(
          immediate.map(async (action) => {
            const response = await executePersonalAction({
              action,
              actor: req.obaritoActor,
              config,
              fetcher,
              messages: request.messages,
              session,
              user: req.user,
            });
            return actionResult(action, response).content;
          }),
        );
        result.actionResults = outcomes;
      } catch (error) {
        return safeError(
          res,
          [403, 404, 409, 412, 422, 428].includes(error.status) ? error.status : 503,
          error.code ?? 'PERSONAL_ACTION_REJECTED',
        );
      }
    }
    if (result.citations.length === 0 && request.searchItems?.length) {
      result.citations = request.searchItems
        .filter((item) => sourceIdOf(item) && revisionIdOf(item))
        .map((item) => citationOf(item, sourceIdOf(item), revisionIdOf(item)));
    }
    void recordUtilization({
      config,
      fetcher,
      session: sessionValue(req),
      result,
      searchItems: request.searchItems,
    });

    const output = completion(body, result);
    if (!request.stream) return res.status(200).json(output);

    res.status(200);
    res.setHeader('content-type', SSE_TYPE);
    res.setHeader('cache-control', 'no-store');
    res.setHeader('x-content-type-options', 'nosniff');
    res.flushHeaders();
    res.write(chunk(config.gateway.modelId, output.choices[0].message.content));
    res.write(chunk(config.gateway.modelId, undefined, 'stop'));
    return res.end('data: [DONE]\n\n');
  });

  return router;
};

module.exports = {
  buildRun,
  createInferenceRouter,
  authorizeInference,
  readEvents,
  readRequest,
  recordUtilization,
  recoverRun,
  validResult,
};
