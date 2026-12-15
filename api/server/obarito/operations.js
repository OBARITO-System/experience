const crypto = require('crypto');
const { COOKIE } = require('./session');

const JSON_TYPE = 'application/json';
const MARKER = /<!--OBARITO_RESULT:([A-Za-z0-9_-]+)-->/g;
const MAX_HISTORY_CHARS = 6000;
const MAX_MEMORY_CHARS = 3000;

const SAVE_MEMORY =
  /^(?:please\s+)?(?:remember|note|keep in mind)(?:\s+that)?[:,]?\s+([\s\S]{2,2000}?)[.!]?$/i;
const LIST_MEMORY =
  /^(?:what do you (?:remember|know) about me|(?:show|list)(?: me)? (?:my |your )?memor(?:y|ies)|what have you remembered)\s*[?.!]*$/i;
const FORGET_MEMORY =
  /^(?:please\s+)?forget (?:everything|all(?: of)? (?:my |your )?memor(?:y|ies))(?: about me)?\s*[.!]*$/i;
const DISCOVER =
  /^(?:please\s+)?(?:find|search(?:\s+for)?|discover|look up|show me)\s+(?:(?:published|public|shared)\s+)?(?:knowledge|information|services?|sources?)\s+(?:about|on|for|regarding)\s+([\s\S]{2,500}?)\s*[?.!]*$/i;
const ECONOMY =
  /^(?:please\s+)?(?:(?:show|open|check|view|what(?:'s| is| are))(?:\s+me)?\s+)?(?:my\s+)?(?:knowledge economy|contributor (?:ledger|earnings|balance)|(?:contribution|knowledge) (?:earnings|rewards)|earnings)(?:\s+(?:summary|status|balance))?\s*[?.!]*$/i;
const PUBLISH =
  /^(?:please\s+)?(?:publish|contribute|share (?:this |that )?(?:publicly|with everyone|with the (?:knowledge )?network)|add (?:this |that )?to the (?:living )?knowledge network)(?:\s+(?:this|that|the following))?(?:\s+knowledge)?(?:\s+that)?\s*[:,-]?\s+([\s\S]{10,2000})$/i;

const text = (value) => (typeof value === 'string' ? value.trim() : '');

/** A short, readable topic for a contribution: its subject, else its opening words. */
const topicOf = (content) => {
  const sentence = content.split(/(?<=[.!?。؟])\s/u)[0];
  const subject = sentence
    .split(
      /\s+(?:is|are|was|were|can|will|does|do|opens?|closes?|has|have|offers?|costs?|provides?|serves?|tests?|runs?|sells?|helps?|accepts?|gives?|charges?|treats?)\s+|\s*[:—–]\s+/iu,
    )[0]
    .replace(/[.!?,;。؟]+$/u, '')
    .trim();
  const topic = subject.length >= 3 && subject.length <= 120 ? subject : sentence.slice(0, 80);
  return topic.replace(/[.!?,;]+$/u, '').trim();
};

const intent = (value) => {
  const input = text(value);
  if (!input || input.length > 2100 || input.startsWith('/')) return;
  let match = input.match(LIST_MEMORY);
  if (match) return { kind: 'memory.list' };
  if (ECONOMY.test(input)) return { kind: 'economy.summary' };
  match = input.match(PUBLISH);
  if (match) {
    const content = text(match[1]);
    return { kind: 'knowledge.publish', content, label: topicOf(content) };
  }
  match = input.match(FORGET_MEMORY);
  if (match) return { kind: 'memory.forget' };
  match = input.match(SAVE_MEMORY);
  if (match) {
    const content = text(match[1]);
    return {
      kind: 'memory.save',
      content,
      memoryKind: /\b(prefer|like|want|always|never|call me)\b/i.test(content)
        ? 'preference'
        : 'fact',
    };
  }
  match = input.match(DISCOVER);
  if (match) return { kind: 'knowledge.discover', query: text(match[1]) };
};

const languageOf = (value) => {
  const tag = typeof value === 'string' ? value.split(',')[0]?.split(/[-;]/)[0]?.trim() : '';
  return /^[A-Za-z]{2,3}$/.test(tag ?? '') ? tag.toLowerCase() : 'en';
};

const result = (kind, content, status = 'completed', citations) => ({
  schemaVersion: 1,
  kind,
  id: crypto.randomUUID(),
  content,
  ...(citations?.length ? { citations } : {}),
  actions: [],
  status,
});

const platformCall = async ({ config, fetcher, session, url, method = 'GET', body }) => {
  const response = await fetcher(url, {
    method,
    headers: {
      accept: JSON_TYPE,
      cookie: `${COOKIE}=${session}`,
      ...(body !== undefined ? { 'content-type': JSON_TYPE } : {}),
    },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    redirect: 'error',
    signal: AbortSignal.timeout(config.platform.timeoutMs),
  });
  if (!response.ok) {
    throw Object.assign(new Error('Platform request failed'), {
      code: `PLATFORM_${response.status}`,
    });
  }
  return response.status === 204 ? undefined : response.json();
};

const listMemories = async ({ config, fetcher, session }) => {
  const body = await platformCall({ config, fetcher, session, url: config.platform.memoryUrl });
  return Array.isArray(body?.items) ? body.items : [];
};

const amount = ({ amountMinor, currency }) => {
  const minor = BigInt(amountMinor ?? 0);
  const sign = minor < 0n ? '-' : '';
  const abs = minor < 0n ? -minor : minor;
  return `${sign}${abs / 100n}.${String(abs % 100n).padStart(2, '0')} ${currency}`;
};

/** Knowledge Economy summary from the Platform contributor utilization, ledger and payouts. */
const economySummary = async ({ config, fetcher, session }) => {
  const base = config.platform.contributorUrl;
  const [utilization, ledger, payouts] = await Promise.all(
    ['utilization', 'ledger', 'payouts'].map((path) =>
      platformCall({ config, fetcher, session, url: `${base}/${path}` }),
    ),
  );
  const used = (utilization?.items ?? []).reduce(
    (total, item) => ({
      eligible: total.eligible + Number(item.eligibleUses ?? 0),
      excluded: total.excluded + Number(item.excludedSignals ?? 0),
    }),
    { eligible: 0, excluded: 0 },
  );
  const balances = (ledger?.balances ?? []).map(amount);
  const pending = (payouts?.items ?? []).filter((item) => item.state !== 'paid').length;
  const synthetic = ledger?.classification === 'synthetic';
  return {
    columns: ['Knowledge Economy', 'Value'],
    rows: [
      ['Contributions used in answers', String((utilization?.items ?? []).length)],
      ['Eligible uses', String(used.eligible)],
      ['Excluded signals', String(used.excluded)],
      ['Allocations', String((ledger?.items ?? []).length)],
      [
        synthetic ? 'Balance (pre-launch, held)' : 'Balance',
        balances.length ? balances.join(', ') : 'None yet',
      ],
      [
        'Payouts',
        ledger?.payoutStatus === 'blocked'
          ? 'Not yet open'
          : `${pending} pending of ${(payouts?.items ?? []).length}`,
      ],
      ['Policy', utilization?.policyVersion ?? 'Unavailable'],
    ],
  };
};

/** Executes an explicitly requested personal operation and returns a typed result. */
const runOperation = async ({ operation, config, fetcher, session }) => {
  if (operation.kind === 'economy.summary') {
    return result('table', await economySummary({ config, fetcher, session }));
  }
  if (operation.kind === 'memory.save') {
    const consent = await platformCall({
      config,
      fetcher,
      session,
      url: config.platform.consentsUrl,
      method: 'POST',
      body: { purpose: 'memory_capture' },
    });
    await platformCall({
      config,
      fetcher,
      session,
      url: config.platform.memoryUrl,
      method: 'POST',
      body: {
        kind: operation.memoryKind,
        content: operation.content,
        consentId: consent.id,
        sourceProvenance: { kind: 'direct' },
      },
    });
    return result(
      'text',
      `I'll remember that: ${operation.content}\n\nAsk "what do you remember about me?" to review it, or "forget everything" to clear it.`,
    );
  }
  if (operation.kind === 'memory.list') {
    const items = await listMemories({ config, fetcher, session });
    if (items.length === 0) return result('text', "I haven't been asked to remember anything yet.");
    return result(
      'list',
      items.slice(0, 100).map((item) => text(item.content).slice(0, 4000)),
    );
  }
  if (operation.kind === 'memory.forget') {
    const items = await listMemories({ config, fetcher, session });
    for (const item of items) {
      await platformCall({
        config,
        fetcher,
        session,
        url: `${config.platform.memoryUrl}/${encodeURIComponent(item.id)}`,
        method: 'DELETE',
      });
    }
    return result(
      'text',
      `Done. I removed ${items.length} saved ${items.length === 1 ? 'memory' : 'memories'}.`,
    );
  }
};

const STOP_WORDS = new Set(
  'a an and are as at be but by can could do does did for from had has have how i if in into is it its me my of on or our please should so tell than that the their them then there these they this to us was we were what when where which who why will with would you your about any some get find know need want'.split(
    ' ',
  ),
);
const MIN_RELEVANCE = 0.1;

/** Content words of an ordinary question, matched as alternatives in any language. */
const keywordsOf = (value) =>
  [
    ...new Set(
      (
        text(value)
          .toLowerCase()
          .normalize('NFKC')
          .match(/[\p{L}\p{N}_-]+/gu) ?? []
      ).filter((word) => word.length > 1 && !STOP_WORDS.has(word)),
    ),
  ].slice(0, 12);

const discoveryQuery = (query) => {
  const keywords = keywordsOf(query);
  if (keywords.length === 0) return;
  return {
    query: keywords.join(' or '),
    scope: 'public',
    languages: [],
    limit: 5,
    cursor: null,
    filters: {},
  };
};

const relevant = (items) =>
  items.filter((item) => Number(item?.score) >= MIN_RELEVANCE).slice(0, 3);

/** Personal context sent with an ordinary answer: saved memories and recent turns. */
const personalContext = async ({ config, fetcher, session, history }) => {
  let memories = [];
  try {
    memories = await listMemories({ config, fetcher, session });
  } catch {
    memories = [];
  }
  const sections = [];
  let budget = MAX_MEMORY_CHARS;
  const remembered = [];
  for (const item of memories) {
    const line = `- ${text(item.content)}`;
    if (line.length > budget) break;
    budget -= line.length;
    remembered.push(line);
  }
  if (remembered.length) {
    sections.push(`What the user asked OBARITO to remember:\n${remembered.join('\n')}`);
  }
  if (history) sections.push(`Conversation so far:\n${history}`);
  return sections.join('\n\n');
};

const plain = (content) =>
  content.replace(MARKER, (_match, encoded) => {
    try {
      const decoded = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8'));
      if (typeof decoded?.content === 'string') return decoded.content;
      if (Array.isArray(decoded?.content))
        return decoded.content.filter((v) => typeof v === 'string').join('\n');
    } catch {
      return '';
    }
    return '';
  });

const historyOf = (messages) => {
  const lastUser = messages.map((message) => message.role).lastIndexOf('user');
  const prior = messages
    .slice(0, lastUser < 0 ? 0 : lastUser)
    .filter((message) => message.role !== 'system')
    .map(
      (message) =>
        `${message.role === 'user' ? 'User' : 'OBARITO'}: ${text(plain(message.content))}`,
    )
    .filter((line) => !/^(User|OBARITO):\s*$/.test(line));
  const kept = [];
  let budget = MAX_HISTORY_CHARS;
  for (const line of prior.reverse()) {
    const clipped = line.length > 1500 ? `${line.slice(0, 1500)}…` : line;
    if (clipped.length > budget) break;
    budget -= clipped.length;
    kept.unshift(clipped);
  }
  return kept.join('\n');
};

module.exports = {
  discoveryQuery,
  keywordsOf,
  relevant,
  economySummary,
  historyOf,
  intent,
  languageOf,
  personalContext,
  plain,
  runOperation,
};
