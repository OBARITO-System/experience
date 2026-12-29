const { historyOf, intent, personalContext, runOperation } = require('./operations');
jest.mock('~/models', () => ({ getConvosByCursor: jest.fn() }));
const { getConvosByCursor } = require('~/models');

const config = {
  platform: {
    timeoutMs: 1000,
    consentsUrl: 'https://platform.test/v1/consents',
    memoryUrl: 'https://platform.test/v1/workspace/memory',
  },
};

const reply = (status, body) => ({ ok: status < 300, status, json: async () => body });

describe('OBARITO conversational operations', () => {
  it('recognizes explicit personal operations and knowledge discovery', () => {
    expect(intent('Remember that I prefer concise replies.')).toEqual({
      kind: 'memory.save',
      content: 'I prefer concise replies',
      memoryKind: 'preference',
    });
    expect(intent('What do you remember about me?')).toEqual({ kind: 'memory.list' });
    expect(intent('Forget everything')).toEqual({ kind: 'memory.forget' });
    expect(intent('Find published knowledge about water quality.')).toEqual({
      kind: 'knowledge.discover',
      query: 'water quality',
    });
    expect(intent('Find my previous conversation about water quality')).toEqual({
      kind: 'conversation.search',
      query: 'water quality',
    });
    expect(intent('Show my previous conversations')).toEqual({
      kind: 'conversation.search',
      query: undefined,
    });
    expect(intent('Switch to dark mode')).toEqual({
      kind: 'interface.preference',
      changes: { theme: 'dark' },
    });
    expect(intent('Make the text bigger')).toEqual({
      kind: 'interface.preference',
      changes: { scaleDelta: 0.1 },
    });
    expect(intent('Change my interface language to French')).toEqual({
      kind: 'interface.preference',
      changes: { locale: 'fr' },
    });
    expect(intent('Change my interface language to Brazilian Portuguese')).toEqual({
      kind: 'interface.preference',
      changes: { locale: 'pt-BR' },
    });
    expect(intent('Change my interface language to zh-hant')).toEqual({
      kind: 'interface.preference',
      changes: { locale: 'zh-Hant' },
    });
    expect(intent('How do I remember names better?')).toBeUndefined();
    expect(intent('/obarito service discover {}')).toBeUndefined();
  });

  it('recognizes only bounded, explicit task, document and correction intents', () => {
    expect(
      intent('Create a task titled "Call the clinic" with note "Ask for Saturday hours"'),
    ).toEqual({
      kind: 'task.create',
      title: 'Call the clinic',
      note: 'Ask for Saturday hours',
    });
    expect(intent('Update the task "Call the clinic" with note "Ask for Sunday hours"')).toEqual({
      kind: 'task.update',
      target: 'Call the clinic',
      note: 'Ask for Sunday hours',
    });
    expect(intent('Complete the task "Call the clinic"')).toEqual({
      kind: 'task.complete',
      target: 'Call the clinic',
    });
    expect(
      intent(
        'Correct the memory "I prefer morning appointments" to "I prefer afternoon appointments" because "My schedule changed"',
      ),
    ).toEqual({
      kind: 'memory.correct',
      target: 'I prefer morning appointments',
      content: 'I prefer afternoon appointments',
      reason: 'My schedule changed',
    });
    expect(intent('Store a document named "Clinic notes" with content "Saturday at 10"')).toEqual({
      kind: 'document.store',
      name: 'Clinic notes',
      content: 'Saturday at 10',
    });
    expect(intent('Show me my document named "Clinic notes"')).toEqual({
      kind: 'document.retrieve',
      target: 'Clinic notes',
    });
    expect(intent('Create a task titled Call the clinic with note Ask for Saturday hours')).toEqual(
      {
        kind: 'task.create',
        title: 'Call the clinic',
        note: 'Ask for Saturday hours',
      },
    );
    expect(intent('Update the task Call the clinic with note Ask for Sunday hours')).toEqual({
      kind: 'task.update',
      target: 'Call the clinic',
      note: 'Ask for Sunday hours',
    });
    expect(intent('Complete the task Call the clinic')).toEqual({
      kind: 'task.complete',
      target: 'Call the clinic',
    });
    expect(intent('Complete the task titled "Call the clinic".')).toEqual({
      kind: 'task.complete',
      target: 'Call the clinic',
    });
    expect(
      intent('Update the task named "Call the clinic" with note "Ask about Saturday"'),
    ).toEqual({
      kind: 'task.update',
      target: 'Call the clinic',
      note: 'Ask about Saturday',
    });
    expect(
      intent('Correct memory I prefer mornings to I prefer afternoons because My schedule changed'),
    ).toEqual({
      kind: 'memory.correct',
      target: 'I prefer mornings',
      content: 'I prefer afternoons',
      reason: 'My schedule changed',
    });
    expect(intent('Store document named Clinic notes with content Saturday at 10')).toEqual({
      kind: 'document.store',
      name: 'Clinic notes',
      content: 'Saturday at 10',
    });
    expect(
      intent('Store a document named "checkup-1.md" containing "Bring previous reports"'),
    ).toEqual({
      kind: 'document.store',
      name: 'checkup-1.md',
      content: 'Bring previous reports',
    });
    expect(intent('Store a document named checkup-1.md containing Bring previous reports')).toEqual(
      {
        kind: 'document.store',
        name: 'checkup-1.md',
        content: 'Bring previous reports',
      },
    );
    expect(intent('Retrieve document named Clinic notes')).toEqual({
      kind: 'document.retrieve',
      target: 'Clinic notes',
    });
    expect(intent('Create some kind of task when appropriate')).toBeUndefined();
    expect(intent('Update that task with my latest thoughts')).toBeUndefined();
  });

  it('searches and reopens only the current user’s conversations', async () => {
    getConvosByCursor
      .mockResolvedValueOnce({
        conversations: [
          {
            conversationId: '65a000000000000000000001',
            title: 'Water quality in Dhaka',
            updatedAt: '2026-12-15T10:00:00.000Z',
          },
        ],
      })
      .mockResolvedValueOnce({
        conversations: [
          {
            conversationId: '65a000000000000000000002',
            title: 'Older water quality notes',
            updatedAt: '2026-12-14T10:00:00.000Z',
          },
        ],
      });

    const operation = await runOperation({
      operation: intent('Find my previous conversation about water quality'),
      config,
      fetcher: jest.fn(),
      session: 'token',
      userId: 'current-user',
    });

    expect(getConvosByCursor).toHaveBeenNthCalledWith(1, 'current-user', {
      limit: 5,
      isArchived: false,
      search: 'water quality',
    });
    expect(getConvosByCursor).toHaveBeenNthCalledWith(2, 'current-user', {
      limit: 5,
      isArchived: true,
      search: 'water quality',
    });
    expect(operation.content).toEqual([
      {
        type: 'conversation',
        conversationId: '65a000000000000000000001',
        title: 'Water quality in Dhaka',
      },
      {
        type: 'conversation',
        conversationId: '65a000000000000000000002',
        title: 'Older water quality notes',
      },
    ]);
  });

  it('keeps current UUID conversation identities reopenable', async () => {
    const id = '019b2a3c-4d5e-7f60-8a1b-2c3d4e5f6a7b';
    getConvosByCursor.mockResolvedValueOnce({
      conversations: [{ conversationId: id, title: 'Current format', updatedAt: '2026-12-15' }],
    });
    getConvosByCursor.mockResolvedValueOnce({ conversations: [] });
    const operation = await runOperation({
      operation: intent('Show my previous conversations'),
      config,
      fetcher: jest.fn(),
      session: 'token',
      userId: 'current-user',
    });
    expect(operation.content).toEqual([
      { type: 'conversation', conversationId: id, title: 'Current format' },
    ]);
  });

  it('returns a typed interface preference change', async () => {
    const operation = intent('Set my theme to dark');
    const response = await runOperation({
      operation,
      config,
      fetcher: jest.fn(),
      session: 'token',
    });
    expect(response).toMatchObject({
      kind: 'text',
      actions: [
        {
          capability: 'interface.preference',
          version: 1,
          pendingApproval: false,
          metadata: { theme: 'dark' },
        },
      ],
    });
  });

  it('records a memory only after an explicit consent grant', async () => {
    const fetcher = jest
      .fn()
      .mockResolvedValueOnce(reply(201, { id: 'consent-1' }))
      .mockResolvedValueOnce(reply(201, { id: 'memory-1' }));
    const result = await runOperation({
      operation: intent('Remember that my city is Dhaka'),
      config,
      fetcher,
      session: 'token',
    });
    expect(fetcher.mock.calls[0][0]).toBe(config.platform.consentsUrl);
    expect(JSON.parse(fetcher.mock.calls[1][1].body)).toMatchObject({
      kind: 'fact',
      content: 'my city is Dhaka',
      consentId: 'consent-1',
    });
    expect(fetcher.mock.calls[1][1].headers.cookie).toBe('obarito_session=token');
    expect(result).toMatchObject({ kind: 'text', status: 'completed' });
  });

  it('fails instead of claiming a memory was saved', async () => {
    const fetcher = jest.fn().mockResolvedValue(reply(403, {}));
    await expect(
      runOperation({ operation: intent('Remember that x is y'), config, fetcher, session: 't' }),
    ).rejects.toMatchObject({ code: 'PLATFORM_403' });
  });

  it('summarizes the Knowledge Economy from the contributor ledger', async () => {
    expect(intent('Show my Knowledge Economy')).toEqual({ kind: 'economy.summary' });
    expect(intent('What are my earnings?')).toEqual({ kind: 'economy.summary' });
    expect(intent('Explain the knowledge economy of Japan')).toBeUndefined();
    const fetcher = jest
      .fn()
      .mockResolvedValueOnce(
        reply(200, {
          policyVersion: 'v1',
          items: [
            { eligibleUses: 3, excludedSignals: 1 },
            { eligibleUses: 2, excludedSignals: 0 },
          ],
        }),
      )
      .mockResolvedValueOnce(
        reply(200, {
          classification: 'synthetic',
          payoutStatus: 'blocked',
          balances: [{ currency: 'USD', amountMinor: '1205' }],
          items: [{}, {}],
        }),
      )
      .mockResolvedValueOnce(reply(200, { items: [] }));
    const result = await runOperation({
      operation: { kind: 'economy.summary' },
      config: {
        platform: { ...config.platform, contributorUrl: 'https://platform.test/v1/contributor' },
      },
      fetcher,
      session: 'token',
    });
    expect(fetcher.mock.calls.map(([url]) => url)).toEqual([
      'https://platform.test/v1/contributor/utilization',
      'https://platform.test/v1/contributor/ledger',
      'https://platform.test/v1/contributor/payouts',
    ]);
    expect(result.kind).toBe('table');
    expect(result.content.rows).toEqual(
      expect.arrayContaining([
        ['Contributions used in answers', '2'],
        ['Eligible uses', '5'],
        ['Balance (pre-launch, held)', '12.05 USD'],
        ['Payouts', 'Not yet open'],
      ]),
    );
  });

  it('carries recent turns, including typed results, as bounded context', () => {
    const marker = Buffer.from(JSON.stringify({ kind: 'text', content: 'Hello there' })).toString(
      'base64url',
    );
    expect(
      historyOf([
        { role: 'system', content: 'ignored' },
        { role: 'user', content: 'Hi' },
        { role: 'assistant', content: `<!--OBARITO_RESULT:${marker}-->` },
        { role: 'user', content: 'Current' },
      ]),
    ).toBe('User: Hi\nOBARITO: Hello there');
  });

  it('keeps guest conversation history without probing private memory storage', async () => {
    const fetcher = jest.fn();
    await expect(
      personalContext({
        config,
        fetcher,
        session: 'guest-session',
        history: 'User: One\nOBARITO: Two',
        includeMemory: false,
      }),
    ).resolves.toBe('Conversation so far:\nUser: One\nOBARITO: Two');
    expect(fetcher).not.toHaveBeenCalled();
  });

  it('orders and bounds a five-turn history by its durable sequence', () => {
    const messages = [];
    for (let turn = 1; turn <= 5; turn += 1) {
      messages.push(
        { role: 'user', content: `Question ${turn}` },
        { role: 'assistant', content: `Answer ${turn}` },
      );
    }
    messages.push({ role: 'user', content: 'Question 6' });
    const history = historyOf(messages);
    expect(history.indexOf('Question 1')).toBeLessThan(history.indexOf('Question 5'));
    expect(history).toContain('OBARITO: Answer 5');
    expect(history).not.toContain('Question 6');
  });
});
