const crypto = require('crypto');
const fs = require('node:fs');
const path = require('node:path');
const express = require('express');
const { requireJwtAuth } = require('~/server/middleware');
const { COOKIE, sessionValue } = require('./session');
const {
  correctService,
  parseCommand,
  registerService,
  reviewService,
  searchService,
} = require('./search');

const JSON_TYPE = 'application/json';
const SSE_TYPE = 'text/event-stream; charset=utf-8';
const RESULT_VERSION = 1;
const EVENT_KINDS = new Set(['started', 'text_delta', 'completed', 'failed', 'cancelled']);

const safeError = (res, status, code) =>
  res.status(status).json({ error: { code, type: 'about:blank' } });

const locale = (value) => {
  const text = Array.isArray(value) ? value[0] : value;
  if (typeof text !== 'string') return 'en';
  const candidate = text.split(',')[0]?.trim();
  return candidate && /^[A-Za-z]{2,3}(?:-[A-Za-z0-9]{2,8})*$/.test(candidate) ? candidate : 'en';
};

const readRequest = (body, config) => {
  if (!body || body.model !== config.gateway.modelId || !Array.isArray(body.messages)) {
    throw new Error('invalid request');
  }
  if (body.messages.length === 0 || body.messages.length > 200) {
    throw new Error('invalid request');
  }
  const messages = body.messages.map((message) => {
    if (
      !message ||
      !['system', 'user', 'assistant'].includes(message.role) ||
      typeof message.content !== 'string'
    ) {
      throw new Error('invalid request');
    }
    return { role: message.role, content: message.content };
  });
  const source = JSON.stringify(messages);
  if (source.length > config.gateway.maxContextChars) {
    throw new Error('invalid request');
  }
  const requested = Number(body.max_tokens);
  const maxOutputTokens =
    Number.isSafeInteger(requested) && requested > 0
      ? Math.min(requested, config.gateway.maxOutputTokens)
      : config.gateway.maxOutputTokens;
  const text = [...messages].reverse().find((message) => message.role === 'user')?.content;
  if (!text) throw new Error('invalid request');
  return { text, maxOutputTokens, stream: body.stream === true };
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
      text: request.text,
      evidence: request.evidence ?? [],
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

const validResult = (body, runId, config, searchItems = []) => {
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
    body.proposal.actions.length !== 0 ||
    !body.proposal.citations.every(
      (citation) =>
        citation &&
        typeof citation.sourceId === 'string' &&
        typeof citation.revisionId === 'string',
    )
  ) {
    return;
  }
  return {
    schemaVersion: RESULT_VERSION,
    kind: 'text',
    id: body.runId,
    content: body.proposal.content,
    citations: body.proposal.citations.map((citation) => {
      const hit = searchItems.find(
        (item) =>
          item?.citation?.sourceId === citation.sourceId &&
          item?.citation?.revisionId === citation.revisionId,
      );
      return {
        ...hit?.citation,
        sourceId: citation.sourceId,
        revisionId: citation.revisionId,
        ...(hit?.publicationId ? { publicationId: hit.publicationId } : {}),
        ...(hit?.observedAt ? { observedAt: hit.observedAt } : {}),
        ...(hit?.verificationStatus ? { verificationStatus: hit.verificationStatus } : {}),
        ...(hit?.qualityStatus ? { qualityStatus: hit.qualityStatus } : {}),
      };
    }),
    actions: [],
    status: 'completed',
  };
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
  return { runId, kind: body?.status, payload: body };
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
      const sourceId = item?.citation?.sourceId;
      if (typeof sourceId !== 'string' || typeof item?.revisionId !== 'string') return;
      return {
        sourceId,
        revisionId: item.revisionId,
        authorization: 'allowed',
        text: `${item.title ?? ''}\n${item.snippet ?? ''}`.trim(),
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

const releaseHistoryPath = path.resolve(__dirname, '../../../product/release-history.json');

const publicTopic = ({ topic, locale, config }) => {
  const bengali = locale.toLowerCase().startsWith('bn');
  const url = config.public.links[topic === 'whats-new' ? 'about' : topic];
  const copy = {
    en: {
      about: 'About OBARITO',
      contact: 'Contact OBARITO',
      feedback: 'Share feedback in this conversation',
      report: 'Report a problem in this conversation',
      privacy: 'Privacy policy',
      terms: 'Terms of service',
      'whats-new': "What's new",
    },
    bn: {
      about: 'OBARITO সম্পর্কে',
      contact: 'OBARITO যোগাযোগ',
      feedback: 'এই কথোপকথনে মতামত দিন',
      report: 'এই কথোপকথনে সমস্যা রিপোর্ট করুন',
      privacy: 'গোপনীয়তা নীতি',
      terms: 'সেবা শর্ত',
      'whats-new': 'নতুন কী',
    },
  };
  const language = bengali ? 'bn' : 'en';
  if (topic === 'identity') {
    return bengali ? 'আমি OBARITO।' : 'I am OBARITO.';
  }
  if (topic === 'model') {
    return bengali
      ? `OBARITO-এর অধীনে কনফিগার করা মডেল হলো ${config.gateway.modelId}।`
      : `The underlying configured model is ${config.gateway.modelId}.`;
  }
  const title = copy[language][topic];
  if (topic === 'feedback') {
    return `${title}\n\nReply with:\n/obarito submit feedback {"message":"Your feedback","email":"optional"}\n\nDo not include passwords, OTPs or recovery secrets.\n\n${url}`;
  }
  if (topic === 'report') {
    return `${title}\n\nReply with:\n/obarito submit report {"message":"What happened","email":"optional"}\n\nDo not include passwords, OTPs or recovery secrets.\n\n${url}`;
  }
  if (topic === 'whats-new') {
    let history;
    try {
      history = JSON.parse(fs.readFileSync(releaseHistoryPath, 'utf8'));
    } catch {
      return 'Release history is currently unavailable.';
    }
    const releases = history.releases
      .map((release) => {
        const improvements = release.improvements.length
          ? `- ${release.improvements.join('\n- ')}`
          : '';
        const fixes = release.fixes.length ? `Fixes:\n- ${release.fixes.join('\n- ')}` : '';
        return `Version ${release.version} (${release.status})\n${improvements}${fixes ? `\n${fixes}` : ''}`;
      })
      .join('\n\n');
    const experimental = history.experimental.length
      ? `Experimental:\n- ${history.experimental.join('\n- ')}`
      : '';
    const unreleased = history.unreleased.length
      ? `Upcoming and unreleased:\n- ${history.unreleased.join('\n- ')}`
      : '';
    return `${title}\n\n${releases}${experimental ? `\n\n${experimental}` : ''}${unreleased ? `\n\n${unreleased}` : ''}`;
  }
  return `${title}\n\nAuthoritative page: ${url}`;
};

const submitPublic = ({ kind, payload, config, language }) => {
  const dir = config.submissionsDir;
  fs.mkdirSync(dir, { recursive: true });
  const record = {
    id: crypto.randomUUID(),
    kind,
    message: payload.message,
    email: payload.email,
    locale: locale(language),
    createdAt: new Date().toISOString(),
  };
  fs.appendFileSync(path.join(dir, `${kind}.jsonl`), `${JSON.stringify(record)}\n`, 'utf8');
  const bengali = record.locale.startsWith('bn');
  return bengali ? 'আপনার জমা গ্রহণ করা হয়েছে।' : 'Your submission has been received.';
};

const voiceActor = (req) => {
  if (req.obaritoActor) {
    return {
      subjectId: req.obaritoActor.identityId,
      tenantId: req.obaritoActor.tenantId,
      scopes: [...new Set([...(req.obaritoActor.scopes ?? []), 'voice:session'])],
    };
  }
  let subjectId;
  if (typeof req.user?.id === 'string') {
    subjectId = req.user.id;
  } else if (typeof req.user?._id === 'string') {
    subjectId = req.user._id;
  }
  if (!subjectId) return;
  return {
    subjectId,
    tenantId: typeof req.user?.tenantId === 'string' ? req.user.tenantId : 'guest',
    scopes: ['voice:session'],
  };
};

const proxyVoice = async ({ config, fetcher, req, res, path, method = 'POST', body }) => {
  const actor = voiceActor(req);
  if (!actor) return safeError(res, 401, 'PLATFORM_SESSION_REQUIRED');
  let upstream;
  try {
    upstream = await fetcher(new URL(path, config.gateway.origin).href, {
      method,
      headers: { accept: JSON_TYPE, 'content-type': JSON_TYPE },
      body: body ? JSON.stringify(body) : undefined,
      redirect: 'error',
      signal: AbortSignal.timeout(config.gateway.timeoutMs),
    });
  } catch {
    return safeError(res, 503, 'VOICE_PROVIDER_UNAVAILABLE');
  }
  let value;
  try {
    value = await upstream.json();
  } catch {
    return safeError(res, 502, 'INVALID_VOICE_RESPONSE');
  }
  if (!upstream.ok) {
    const code =
      typeof value?.code === 'string' && /^[A-Z0-9_]{1,80}$/.test(value.code)
        ? value.code
        : 'VOICE_REQUEST_REJECTED';
    return safeError(res, upstream.status, code);
  }
  return res.status(upstream.status).json(value);
};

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

  router.get('/v1/voice/status', requireJwtAuth, async (req, res) =>
    proxyVoice({
      config,
      fetcher,
      req,
      res,
      path: '/health/voice',
      method: 'GET',
    }),
  );

  router.post('/v1/voice/sessions', requireJwtAuth, async (req, res) => {
    const actor = voiceActor(req);
    if (!actor) return safeError(res, 401, 'PLATFORM_SESSION_REQUIRED');
    return proxyVoice({
      config,
      fetcher,
      req,
      res,
      path: '/v1/voice/sessions',
      body: {
        schemaVersion: '1.0.0',
        actor,
        locale: typeof req.body?.locale === 'string' ? req.body.locale : 'en',
        captureConsent: req.body?.captureConsent === true,
        ttlSeconds: 300,
        textFallbackConsent: req.body?.textFallbackConsent !== false,
      },
    });
  });

  router.post('/v1/voice/sessions/:id/state', requireJwtAuth, async (req, res) =>
    proxyVoice({
      config,
      fetcher,
      req,
      res,
      path: `/v1/voice/sessions/${encodeURIComponent(req.params.id)}/state`,
      body: { actor: voiceActor(req) },
    }),
  );

  router.post('/v1/voice/sessions/:id/events', requireJwtAuth, async (req, res) =>
    proxyVoice({
      config,
      fetcher,
      req,
      res,
      path: `/v1/voice/sessions/${encodeURIComponent(req.params.id)}/events`,
      body: { actor: voiceActor(req), event: req.body?.event },
    }),
  );

  router.post('/v1/voice/sessions/:id/stop', requireJwtAuth, async (req, res) =>
    proxyVoice({
      config,
      fetcher,
      req,
      res,
      path: `/v1/voice/sessions/${encodeURIComponent(req.params.id)}/stop`,
      body: { actor: voiceActor(req) },
    }),
  );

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

    const identityQuestion =
      /\b(who are you|who you are|what (is|are) you|what model|which model|underlying model|আপনি কে|কে তুমি)\b/i.test(
        request.text,
      );
    if (identityQuestion) {
      const asksModel = /\b(what model|which model|underlying model|মডেল)\b/i.test(request.text);
      const identityText = asksModel
        ? `I am OBARITO. The underlying configured model is ${config.gateway.modelId}.`
        : 'I am OBARITO.';
      const output = directCompletion(
        {
          schemaVersion: 1,
          kind: 'text',
          id: 'obarito-identity',
          content: identityText,
          status: 'completed',
        },
        request.stream,
      );
      if (!request.stream) return res.status(200).json(output);
      res.status(200).type(SSE_TYPE);
      return res.end(output);
    }

    if (command?.kind === 'auth') {
      const output = directCompletion(
        {
          schemaVersion: 1,
          kind: 'auth',
          id: `auth-${command.payload.mode}`,
          content: {
            mode: command.payload.mode,
            createAccountUrl: config.public.links.createAccount,
          },
          status: 'pending',
        },
        request.stream,
      );
      if (!request.stream) return res.status(200).json(output);
      res.status(200).type(SSE_TYPE);
      return res.end(output);
    }

    if (command?.kind === 'public') {
      const text = publicTopic({
        topic: command.payload.topic,
        locale: locale(req.get('accept-language')),
        config,
      });
      const output = directCompletion(
        {
          schemaVersion: 1,
          kind: 'text',
          id: `public-${command.payload.topic}`,
          content: text,
          status: 'current',
        },
        request.stream,
      );
      if (!request.stream) return res.status(200).json(output);
      res.status(200).type(SSE_TYPE);
      return res.end(output);
    }

    if (command?.kind === 'feedback' || command?.kind === 'report') {
      try {
        const text = submitPublic({
          kind: command.kind,
          payload: command.payload,
          config,
          language: req.get('accept-language'),
        });
        const output = directCompletion(
          {
            schemaVersion: 1,
            kind: 'text',
            id: `${command.kind}-submission`,
            content: text,
            status: 'received',
          },
          request.stream,
        );
        if (!request.stream) return res.status(200).json(output);
        res.status(200).type(SSE_TYPE);
        return res.end(output);
      } catch {
        return safeError(res, 503, 'SUBMISSION_STORAGE_UNAVAILABLE');
      }
    }

    if (command?.kind === 'register') {
      try {
        const result = await registerService({ command, config, fetcher });
        const output = directCompletion(result, request.stream);
        if (!request.stream) return res.status(200).json(output);
        res.status(200).type(SSE_TYPE);
        return res.end(output);
      } catch (error) {
        return safeError(res, 503, error.code ?? 'SERVICE_REGISTRATION_FAILED');
      }
    }

    if (command?.kind === 'correct') {
      try {
        const result = await correctService({ command, config, fetcher });
        const output = directCompletion(result, request.stream);
        if (!request.stream) return res.status(200).json(output);
        res.status(200).type(SSE_TYPE);
        return res.end(output);
      } catch (error) {
        return safeError(res, 503, error.code ?? 'SERVICE_CORRECTION_FAILED');
      }
    }

    if (command?.kind === 'review') {
      try {
        const reviewed = await reviewService({ command, config, fetcher });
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
            scope: 'tenant',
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
        request.searchItems = searchItems;
        request.evidence = evidenceFrom(searchItems);
        if (request.evidence.length === 0) {
          return safeError(res, 404, 'SERVICE_DISCOVERY_EMPTY');
        }
      } catch (error) {
        return safeError(res, 503, error.code ?? 'SERVICE_REVIEW_FAILED');
      }
    } else if (command?.kind === 'discover') {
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
    const result = validResult(body, run.runId, config, request.searchItems);
    if (!result) return safeError(res, 502, 'INVALID_INFERENCE_RESPONSE');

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
  recoverRun,
  validResult,
};
