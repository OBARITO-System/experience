const express = require('express');
const { requireJwtAuth } = require('~/server/middleware');

const JSON_TYPE = 'application/json';
const SSE_TYPE = 'text/event-stream; charset=utf-8';
const EVENT_KINDS = new Set(['delta', 'progress', 'result', 'completed', 'failed', 'cancelled']);

const safeError = (res, status, code) => res.status(status).json({ code });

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
  return { messages, maxOutputTokens };
};

const decodeLines = (buffer, dispatch) => {
  const lines = buffer.split(/\r?\n/);
  const rest = lines.pop() ?? '';
  let data = '';
  for (const line of lines) {
    if (line === '') {
      if (data) dispatch(data);
      data = '';
    } else if (line.startsWith('data:')) {
      data += line.slice(5).trimStart();
    }
  }
  return rest;
};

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

const resultMarker = (result) => {
  const json = JSON.stringify(result);
  return `\n\n<!--OBARITO_RESULT:${Buffer.from(json, 'utf8').toString('base64url')}-->\n`;
};

const textPayload = (payload) => {
  if (typeof payload === 'string') return payload;
  if (payload && typeof payload === 'object') {
    if (typeof payload.delta === 'string') return payload.delta;
    if (typeof payload.text === 'string') return payload.text;
  }
  return undefined;
};

const handleGatewayEvent = (event, state, res, config) => {
  if (
    !event ||
    typeof event !== 'object' ||
    !Number.isSafeInteger(event.seq) ||
    event.seq < 0 ||
    typeof event.runId !== 'string' ||
    event.runId.length === 0 ||
    typeof event.at !== 'string' ||
    Number.isNaN(Date.parse(event.at)) ||
    !EVENT_KINDS.has(event.kind)
  ) {
    state.invalid = true;
    return;
  }
  if (event.seq <= state.seq) return;
  if (state.runId && state.runId !== event.runId) {
    state.invalid = true;
    return;
  }
  state.seq = event.seq;
  state.runId = event.runId;

  if (event.kind === 'result' && event.payload && typeof event.payload === 'object') {
    res.write(chunk(config.gateway.modelId, resultMarker(event.payload)));
    return;
  }
  const text = textPayload(event.payload);
  if (text) {
    res.write(chunk(config.gateway.modelId, text));
  }
  if (event.kind === 'completed') {
    state.terminal = true;
    res.write(chunk(config.gateway.modelId, undefined, 'stop'));
  } else if (event.kind === 'cancelled') {
    state.terminal = true;
    res.write(`data: ${JSON.stringify({ error: { code: 'INFERENCE_CANCELLED' } })}\n\n`);
  } else if (event.kind === 'failed') {
    state.terminal = true;
    res.write(`data: ${JSON.stringify({ error: { code: 'INFERENCE_FAILED' } })}\n\n`);
  }
};

const createInferenceRouter = ({ config, fetcher = fetch } = {}) => {
  if (!config) {
    throw new Error('OBARITO inference adapter requires config');
  }
  const router = express.Router();
  router.post('/v1/chat/completions', requireJwtAuth, async (req, res) => {
    let request;
    try {
      request = readRequest(req.body, config);
    } catch {
      return safeError(res, 400, 'INVALID_INFERENCE_REQUEST');
    }

    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), config.gateway.timeoutMs);
    req.on('close', () => {
      if (!res.writableEnded) controller.abort();
    });

    let upstream;
    try {
      upstream = await fetcher(config.gateway.runUrl, {
        method: 'POST',
        headers: {
          accept: SSE_TYPE,
          'content-type': JSON_TYPE,
          authorization: req.get('authorization'),
        },
        body: JSON.stringify({
          modelId: config.gateway.modelId,
          input: {
            actor: req.obaritoIdentity,
            budget: { maxOutputTokens: request.maxOutputTokens },
            locale: locale(req.get('accept-language')),
            sourceRefs: [],
            context: request.messages,
          },
        }),
        signal: controller.signal,
        redirect: 'error',
      });
    } catch (error) {
      clearTimeout(timeout);
      if (error?.name === 'AbortError') return;
      return safeError(res, 503, 'INFERENCE_UNAVAILABLE');
    }

    if (!upstream.ok || !upstream.body) {
      clearTimeout(timeout);
      return safeError(res, 502, 'INFERENCE_REJECTED');
    }

    res.status(200);
    res.setHeader('content-type', SSE_TYPE);
    res.setHeader('cache-control', 'no-store');
    res.setHeader('x-content-type-options', 'nosniff');
    res.flushHeaders();
    const state = { seq: -1, runId: undefined, terminal: false };
    const reader = upstream.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    let streamBytes = 0;
    try {
      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        streamBytes += value?.byteLength ?? 0;
        if (streamBytes > config.gateway.maxStreamBytes) {
          state.invalid = true;
          break;
        }
        buffer += decoder.decode(value, { stream: true });
        buffer = decodeLines(buffer, (data) => {
          try {
            handleGatewayEvent(JSON.parse(data), state, res, config);
          } catch {
            state.invalid = true;
          }
        });
        if (state.invalid || state.terminal) break;
      }
    } catch (error) {
      if (error?.name !== 'AbortError') state.invalid = true;
    }
    if (state.invalid) {
      res.write(`data: ${JSON.stringify({ error: 'INVALID_GATEWAY_STREAM' })}\n\n`);
    } else if (!state.terminal && !controller.signal.aborted) {
      res.write(`data: ${JSON.stringify({ error: 'INCOMPLETE_GATEWAY_STREAM' })}\n\n`);
    }
    clearTimeout(timeout);
    res.end('data: [DONE]\n\n');
  });
  return router;
};

module.exports = {
  createInferenceRouter,
  handleGatewayEvent,
  readRequest,
};
