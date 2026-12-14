jest.mock('~/server/middleware', () => ({
  requireJwtAuth: (_req, _res, next) => next(),
}));

const { handleGatewayEvent, readRequest } = require('./inference');

const config = {
  gateway: {
    modelId: 'obarito-primary',
    maxContextChars: 1000,
    maxOutputTokens: 4096,
    timeoutMs: 300000,
    maxStreamBytes: 1024,
  },
};

describe('OBARITO inference adapter', () => {
  it('accepts only the approved model and bounds context and output', () => {
    expect(
      readRequest(
        {
          model: 'obarito-primary',
          messages: [{ role: 'user', content: 'hello' }],
          max_tokens: 999999,
        },
        config,
      ),
    ).toEqual({
      messages: [{ role: 'user', content: 'hello' }],
      maxOutputTokens: 4096,
    });
    expect(() =>
      readRequest({ model: 'other', messages: [{ role: 'user', content: 'hello' }] }, config),
    ).toThrow();
  });

  it('drops replayed stream sequences and renders typed results as inert data', () => {
    const writes = [];
    const res = { write: (value) => writes.push(value) };
    const state = { seq: 2, terminal: false };
    handleGatewayEvent(
      {
        seq: 2,
        runId: 'run-1',
        kind: 'delta',
        at: '2026-01-01T00:00:00Z',
        payload: 'old',
      },
      state,
      res,
      config,
    );
    handleGatewayEvent(
      {
        seq: 3,
        runId: 'run-1',
        kind: 'result',
        at: '2026-01-01T00:00:01Z',
        payload: { schemaVersion: 1 },
      },
      state,
      res,
      config,
    );
    expect(writes).toHaveLength(1);
    expect(writes[0]).toContain('OBARITO_RESULT');
    expect(writes[0]).not.toContain('<script');
  });

  it('does not claim completion for a missing terminal event', () => {
    const res = { write: jest.fn() };
    const state = { seq: -1, terminal: false };
    handleGatewayEvent(
      {
        seq: 0,
        runId: 'run-1',
        kind: 'delta',
        at: '2026-01-01T00:00:00Z',
        payload: 'hello',
      },
      state,
      res,
      config,
    );
    expect(state.terminal).toBe(false);
    expect(res.write).toHaveBeenCalledWith(expect.stringContaining('hello'));
  });

  it('rejects an event from another run or without its transport fields', () => {
    const res = { write: jest.fn() };
    const state = { seq: 0, runId: 'run-1', terminal: false };
    handleGatewayEvent(
      {
        seq: 1,
        runId: 'run-2',
        kind: 'delta',
        at: '2026-01-01T00:00:00Z',
        payload: 'wrong',
      },
      state,
      res,
      config,
    );
    expect(state.invalid).toBe(true);
    expect(res.write).not.toHaveBeenCalled();
  });

  it('reports failed and cancelled runs as terminal errors, not completions', () => {
    for (const kind of ['failed', 'cancelled']) {
      const res = { write: jest.fn() };
      const state = { seq: -1, terminal: false };
      handleGatewayEvent(
        {
          seq: 0,
          runId: `run-${kind}`,
          kind,
          at: '2026-01-01T00:00:00Z',
          payload: {},
        },
        state,
        res,
        config,
      );
      expect(state.terminal).toBe(true);
      expect(res.write).toHaveBeenCalledWith(
        expect.stringContaining(`INFERENCE_${kind.toUpperCase()}`),
      );
    }
  });
});
