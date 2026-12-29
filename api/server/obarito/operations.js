const crypto = require('crypto');
const { COOKIE } = require('./session');

const JSON_TYPE = 'application/json';
const MARKER = /<!--OBARITO_RESULT:([A-Za-z0-9_-]+)-->/g;
const MAX_HISTORY_CHARS = 6000;
const MAX_MEMORY_CHARS = 3000;
const CONVERSATION_ID =
  /^(?:[a-f0-9]{24}|[0-9a-f]{8}-[0-9a-f]{4}-[17][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12})$/i;

const SAVE_MEMORY =
  /^(?:please\s+)?(?:remember|note|keep in mind)(?:\s+that)?[:,]?\s+([\s\S]{2,2000}?)[.!]?$/i;
const CORRECT_MEMORY =
  /^(?:please\s+)?correct (?:the )?memory (?:that says\s+)?["“]([^"”]{1,500})["”]\s+to\s+["“]([^"”]{1,2000})["”]\s+(?:because|reason:)\s+["“]?([^"”]{1,1000}?)["”]?[.!]?$/i;
const CORRECT_MEMORY_PLAIN =
  /^(?:please\s+)?correct (?:the )?memory (?:that says\s+)?(.{1,500}?)\s+to\s+(.{1,2000}?)\s+(?:because|reason:)\s+(.{1,1000}?)[.!]?$/i;
const LIST_MEMORY =
  /^(?:what do you (?:remember|know) about me|(?:show|list)(?: me)? (?:my |your )?memor(?:y|ies)|what have you remembered)\s*[?.!]*$/i;
const FORGET_MEMORY =
  /^(?:please\s+)?forget (?:everything|all(?: of)? (?:my |your )?memor(?:y|ies))(?: about me)?\s*[.!]*$/i;
const DISCOVER =
  /^(?:please\s+)?(?:find|search(?:\s+for)?|discover|look up|show me)\s+(?:(?:published|public|shared)\s+)?(?:knowledge|information|services?|sources?)\s+(?:about|on|for|regarding)\s+([\s\S]{2,500}?)\s*[?.!]*$/i;
const HISTORY =
  /^(?:please\s+)?(?:(?:find|search(?:\s+for)?|show|list|open|reopen|retrieve|bring up|go back to)\s+(?:me\s+)?(?:(?:my|the)\s+)?(?:(?:previous|past|older|old|earlier|recent|last)\s+)?(?:conversation|chat)s?(?:\s+(?:about|on|with|for|matching|mentioning)\s+([\s\S]{2,400}))?|(?:do you remember|remember)\s+(?:our|the|my)\s+(?:conversation|chat)(?:\s+(?:about|on)\s+([\s\S]{2,400}))?)\s*[?.!]*$/i;
const THEME_PREFERENCE =
  /^(?:please\s+)?(?:set|change|switch)\s+(?:my\s+)?(?:interface\s+)?(?:theme|appearance)\s+to\s+(light|dark|system|automatic)(?:\s+mode)?\s*[.!?]*$/i;
const THEME_MODE =
  /^(?:please\s+)?(?:switch\s+to|turn\s+on|enable|use)\s+(light|dark)\s+mode\s*[.!?]*$/i;
const TEXT_SIZE =
  /^(?:please\s+)?(?:set|change)\s+(?:my\s+)?(?:text\s+size|font\s+size|interface\s+scale)\s+to\s+(\d{2,3})%?\s*[.!?]*$/i;
const LANGUAGE_PREFERENCE =
  /^(?:please\s+)?(?:set|change|switch)\s+(?:my\s+)?(?:interface\s+)?(?:language|locale)\s+(?:to|as)\s+([\p{L}\p{N}-]{2,35}(?:\s+[\p{L}\p{N}-]{2,35})?)\s*[.!?]*$/iu;
const LARGER_TEXT =
  /^(?:please\s+)?(?:make|set)\s+(?:the\s+)?(?:text|interface)\s+(?:bigger|larger)\s*[.!?]*$/i;
const SMALLER_TEXT =
  /^(?:please\s+)?(?:make|set)\s+(?:the\s+)?(?:text|interface)\s+smaller\s*[.!?]*$/i;
const RESET_TEXT_SIZE =
  /^(?:please\s+)?(?:reset|restore)\s+(?:the\s+)?(?:text\s+size|font\s+size|interface\s+scale)\s*[.!?]*$/i;
const ECONOMY =
  /^(?:please\s+)?(?:(?:show|open|check|view|what(?:'s| is| are))(?:\s+me)?\s+)?(?:my\s+)?(?:knowledge economy|contributor (?:ledger|earnings|balance)|(?:contribution|knowledge) (?:earnings|rewards)|earnings)(?:\s+(?:summary|status|balance))?\s*[?.!]*$/i;
const PUBLISH =
  /^(?:please\s+)?(?:publish|contribute|share (?:this |that )?(?:publicly|with everyone|with the (?:knowledge )?network)|add (?:this |that )?to the (?:living )?knowledge network)(?:\s+(?:this|that|the following))?(?:\s+knowledge)?(?:\s+that)?\s*[:,-]?\s+([\s\S]{10,2000})$/i;
const CREATE_TASK =
  /^(?:please\s+)?create (?:a )?task titled\s+["“]([^"”]{1,500})["”](?:\s+with (?:the )?note\s+["“]([^"”]{0,20000})["”])?[.!]?$/i;
const CREATE_TASK_PLAIN_NOTE =
  /^(?:please\s+)?create (?:a )?task titled\s+(.{1,500}?)\s+with (?:the )?note\s+(.{1,20000}?)[.!]?$/i;
const CREATE_TASK_PLAIN = /^(?:please\s+)?create (?:a )?task titled\s+(.{1,500}?)[.!]?$/i;
const UPDATE_TASK =
  /^(?:please\s+)?update (?:the )?task\s+["“]([^"”]{1,500})["”]\s+with\s+(.{2,20000})[.!]?$/i;
const UPDATE_TASK_PLAIN =
  /^(?:please\s+)?update (?:the )?task\s+(.{1,500}?)\s+with\s+(.{2,20000})[.!]?$/i;
const COMPLETE_TASK =
  /^(?:please\s+)?(?:complete|finish|mark (?:as )?complete) (?:the )?task\s+["“]([^"”]{1,500})["”][.!]?$/i;
const COMPLETE_TASK_PLAIN =
  /^(?:please\s+)?(?:complete|finish|mark (?:as )?complete) (?:the )?task\s+(.{1,500}?)[.!]?$/i;
const STORE_DOCUMENT =
  /^(?:please\s+)?(?:save|store) (?:a )?document (?:named|titled)\s+["“]([^"”]{1,500})["”]\s+(?:with (?:the )?content|containing)\s+["“]([\s\S]{0,2000000})["”][.!]?$/i;
const STORE_DOCUMENT_PLAIN =
  /^(?:please\s+)?(?:save|store) (?:a )?document (?:named|titled)\s+(.{1,500}?)\s+(?:with (?:the )?content|containing)\s+([\s\S]{1,2000000}?)[.!]?$/i;
const RETRIEVE_DOCUMENT =
  /^(?:please\s+)?(?:open|retrieve|show me) (?:my |the )?document (?:named|titled)\s+["“]([^"”]{1,500})["”][.!?]*$/i;
const RETRIEVE_DOCUMENT_PLAIN =
  /^(?:please\s+)?(?:open|retrieve|show me) (?:my |the )?document (?:named|titled)\s+(.{1,500}?)[.!?]*$/i;

const text = (value) => (typeof value === 'string' ? value.trim() : '');

const targetOf = (value) => {
  let target = text(value)
    .replace(/^(?:titled|called|named)\s+/i, '')
    .trim();
  target = target.replace(/[.!?]+$/u, '').trim();
  if (
    (target.startsWith('"') && target.endsWith('"')) ||
    (target.startsWith('“') && target.endsWith('”')) ||
    (target.startsWith("'") && target.endsWith("'"))
  ) {
    target = target.slice(1, -1).trim();
  }
  return target.replace(/[.!?]+$/u, '').trim();
};

const preferenceLocale = (value) => {
  const key = value.trim().toLowerCase().replace(/_/g, '-');
  const codes = [
    'ar',
    'bo',
    'bs',
    'ca',
    'cs',
    'da',
    'de',
    'en',
    'es',
    'et',
    'fa',
    'fi',
    'fr',
    'he',
    'hi',
    'hu',
    'hy',
    'id',
    'is',
    'it',
    'ja',
    'ka',
    'ko',
    'lt',
    'lv',
    'mr',
    'nb',
    'nl',
    'nn',
    'pl',
    'pt-BR',
    'pt-PT',
    'ru',
    'sk',
    'sl',
    'sv',
    'ta',
    'th',
    'tr',
    'ug',
    'uk',
    'vi',
    'zh-Hans',
    'zh-Hant',
  ];
  const canonical = codes.find((code) => code.toLowerCase() === key);
  if (canonical) return canonical;
  const names = {
    arabic: 'ar',
    bosnian: 'bs',
    catalan: 'ca',
    chinese: 'zh-Hans',
    'simplified chinese': 'zh-Hans',
    'traditional chinese': 'zh-Hant',
    czech: 'cs',
    danish: 'da',
    dutch: 'nl',
    english: 'en',
    estonian: 'et',
    finnish: 'fi',
    french: 'fr',
    german: 'de',
    hebrew: 'he',
    hindi: 'hi',
    hungarian: 'hu',
    icelandic: 'is',
    indonesian: 'id',
    italian: 'it',
    japanese: 'ja',
    korean: 'ko',
    lithuanian: 'lt',
    latvian: 'lv',
    marathi: 'mr',
    norwegian: 'nb',
    polish: 'pl',
    portuguese: 'pt-PT',
    'brazilian portuguese': 'pt-BR',
    russian: 'ru',
    slovak: 'sk',
    slovenian: 'sl',
    spanish: 'es',
    swedish: 'sv',
    tamil: 'ta',
    thai: 'th',
    turkish: 'tr',
    ukrainian: 'uk',
    vietnamese: 'vi',
    tibetan: 'bo',
    uyghur: 'ug',
  };
  return names[key];
};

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
  match = input.match(HISTORY);
  if (match) return { kind: 'conversation.search', query: text(match[1] ?? match[2]) || undefined };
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
  match = input.match(CORRECT_MEMORY) ?? input.match(CORRECT_MEMORY_PLAIN);
  if (match) {
    return {
      kind: 'memory.correct',
      target: text(match[1]),
      content: text(match[2]),
      reason: text(match[3]),
    };
  }
  match =
    input.match(CREATE_TASK) ??
    input.match(CREATE_TASK_PLAIN_NOTE) ??
    input.match(CREATE_TASK_PLAIN);
  if (match) return { kind: 'task.create', title: text(match[1]), note: text(match[2]) };
  match = input.match(COMPLETE_TASK) ?? input.match(COMPLETE_TASK_PLAIN);
  if (match) return { kind: 'task.complete', target: targetOf(match[1]) };
  match = input.match(UPDATE_TASK) ?? input.match(UPDATE_TASK_PLAIN);
  if (match) {
    const changes = text(match[2]);
    const title =
      changes.match(/\btitle\s+["“]([^"”]{1,500})["”]/i)?.[1] ??
      changes.match(/^title\s+(.{1,500}?)$/i)?.[1];
    const note =
      changes.match(/\bnote\s+["“]([\s\S]{0,20000}?)["”](?:\s+and|$)/i)?.[1] ??
      changes.match(/^note\s+([\s\S]{1,20000}?)$/i)?.[1];
    const state = changes.match(/\bstate\s+(open|in[_ ]progress|completed|cancelled)\b/i)?.[1];
    if (!title && note == null && !state) return;
    return {
      kind: 'task.update',
      target: targetOf(match[1]),
      ...(title ? { title: text(title) } : {}),
      ...(note != null ? { note } : {}),
      ...(state ? { state: state.toLowerCase().replace(' ', '_') } : {}),
    };
  }
  match = input.match(STORE_DOCUMENT) ?? input.match(STORE_DOCUMENT_PLAIN);
  if (match) return { kind: 'document.store', name: text(match[1]), content: match[2] };
  match = input.match(RETRIEVE_DOCUMENT) ?? input.match(RETRIEVE_DOCUMENT_PLAIN);
  if (match) return { kind: 'document.retrieve', target: text(match[1]) };
  match = input.match(THEME_PREFERENCE) ?? input.match(THEME_MODE);
  if (match) {
    const theme = match[1].toLowerCase() === 'automatic' ? 'system' : match[1].toLowerCase();
    return { kind: 'interface.preference', changes: { theme } };
  }
  match = input.match(TEXT_SIZE);
  if (match && Number(match[1]) >= 50 && Number(match[1]) <= 150) {
    return { kind: 'interface.preference', changes: { uiScale: Number(match[1]) / 100 } };
  }
  if (LARGER_TEXT.test(input)) {
    return { kind: 'interface.preference', changes: { scaleDelta: 0.1 } };
  }
  if (SMALLER_TEXT.test(input)) {
    return { kind: 'interface.preference', changes: { scaleDelta: -0.1 } };
  }
  if (RESET_TEXT_SIZE.test(input)) {
    return { kind: 'interface.preference', changes: { uiScale: 1 } };
  }
  match = input.match(LANGUAGE_PREFERENCE);
  if (match) {
    const requested = text(match[1]);
    const locale = preferenceLocale(requested);
    return locale
      ? { kind: 'interface.preference', changes: { locale } }
      : { kind: 'interface.preference.unsupported', requested };
  }
  match = input.match(DISCOVER);
  if (match) return { kind: 'knowledge.discover', query: text(match[1]) };
};

const languageOf = (value, content) => {
  const tag = typeof value === 'string' ? value.split(',')[0]?.split(/[-;]/)[0]?.trim() : '';
  const language = /^[A-Za-z]{2,3}$/.test(tag ?? '') ? tag.toLowerCase() : 'en';
  if (language !== 'en' || typeof content !== 'string') return language;
  const bengali = (content.match(/[\u0980-\u09ff]/gu) ?? []).length;
  const other = (content.match(/\p{L}/gu) ?? []).length - bengali;
  return bengali > other ? 'bn' : language;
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
const runOperation = async ({ operation, config, fetcher, session, userId }) => {
  if (operation.kind === 'economy.summary') {
    return result('table', await economySummary({ config, fetcher, session }));
  }
  if (operation.kind === 'conversation.search') {
    if (!userId) {
      throw Object.assign(new Error('Conversation owner unavailable'), {
        code: 'CONVERSATION_OWNER_UNAVAILABLE',
      });
    }
    const { getConvosByCursor } = require('~/models');
    const search = text(operation.query);
    const pages = await Promise.all(
      [false, true].map((isArchived) =>
        getConvosByCursor(userId, {
          limit: 5,
          isArchived,
          ...(search ? { search } : {}),
        }),
      ),
    );
    const unique = new Map();
    for (const conversation of pages.flatMap((page) => page.conversations ?? [])) {
      const id = text(conversation.conversationId);
      if (!CONVERSATION_ID.test(id) || unique.has(id)) continue;
      unique.set(id, conversation);
    }
    const conversations = [...unique.values()]
      .sort((left, right) => Date.parse(right.updatedAt) - Date.parse(left.updatedAt))
      .slice(0, 10)
      .map((conversation) => ({
        type: 'conversation',
        conversationId: conversation.conversationId,
        title: text(conversation.title).slice(0, 200) || 'Untitled conversation',
      }));
    if (conversations.length === 0) {
      return result(
        'text',
        search
          ? `I couldn't find a previous conversation about "${search}".`
          : 'I could not find any previous conversations in this account.',
      );
    }
    return result('list', conversations);
  }
  if (operation.kind === 'interface.preference') {
    const changes = operation.changes ?? {};
    const descriptions = [];
    if (changes.theme) descriptions.push(`the theme to ${changes.theme}`);
    if (changes.uiScale != null)
      descriptions.push(`the text size to ${Math.round(changes.uiScale * 100)}%`);
    if (changes.scaleDelta === 0.1) descriptions.push('the text size larger');
    if (changes.scaleDelta === -0.1) descriptions.push('the text size smaller');
    if (changes.locale) descriptions.push(`the interface language to ${changes.locale}`);
    const response = result('text', `Done. I changed ${descriptions.join(' and ')}.`);
    response.actions = [
      { capability: 'interface.preference', version: 1, pendingApproval: false, metadata: changes },
    ];
    return response;
  }
  if (operation.kind === 'interface.preference.unsupported') {
    return result(
      'text',
      `The interface does not currently support ${operation.requested} as a display language.`,
    );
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
const personalContext = async ({ config, fetcher, session, history, includeMemory = true }) => {
  let memories = [];
  if (includeMemory) {
    try {
      memories = await listMemories({ config, fetcher, session });
    } catch {
      memories = [];
    }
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
