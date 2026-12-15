const { historyOf, intent, runOperation } = require('./operations');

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
    expect(intent('How do I remember names better?')).toBeUndefined();
    expect(intent('/obarito service discover {}')).toBeUndefined();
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
});
