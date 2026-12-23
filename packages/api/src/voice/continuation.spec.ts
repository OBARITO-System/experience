import { createVoiceContinuation } from './continuation';

const result = (overrides: Record<string, unknown> = {}) => ({
  schemaVersion: 1,
  kind: 'text',
  id: 'result-1',
  content: 'The completed answer',
  citations: [{ sourceId: 'source-1', revisionId: 'revision-1' }],
  actions: [],
  status: 'completed',
  ...overrides,
});

const marker = (value: ReturnType<typeof result>) =>
  `<!--OBARITO_RESULT:${Buffer.from(JSON.stringify(value)).toString('base64url')}-->`;

describe('voice continuation', () => {
  it('preserves completed cited proposals and omits failed or in-progress output', () => {
    const proposal = result();
    const continuation = createVoiceContinuation({
      conversationId: 'conversation-1',
      turnId: 'current-turn',
      actor: {
        subjectId: 'actor-1',
        tenantId: 'tenant-1',
        scopes: ['inference:answer'],
      },
      messages: [
        {
          messageId: 'completed-turn',
          text: marker(proposal),
        },
        {
          messageId: 'delta-turn',
          text: 'partial response',
          unfinished: true,
        },
        {
          messageId: 'failed-turn',
          text: marker(result({ id: 'failed-result' })),
          error: true,
        },
        {
          messageId: 'cancelled-turn',
          text: marker(result({ id: 'cancelled-result' })),
          status: 'cancelled',
        },
        {
          messageId: 'interrupted-turn',
          text: marker(result({ id: 'interrupted-result' })),
          finish_reason: 'incomplete',
        },
      ],
    });

    expect(continuation).toEqual({
      schemaVersion: 1,
      conversationId: 'conversation-1',
      turnId: 'current-turn',
      turnSequence: 2,
      actor: {
        subjectId: 'actor-1',
        tenantId: 'tenant-1',
        scopes: ['inference:answer'],
      },
      completedTurns: [
        {
          turnId: 'completed-turn',
          turnSequence: 1,
          assistant: proposal,
        },
      ],
    });
  });

  it('rejects completed-looking proposals with executable actions or bad citations', () => {
    const continuation = createVoiceContinuation({
      conversationId: 'conversation-1',
      turnId: 'current-turn',
      actor: {
        subjectId: 'actor-1',
        tenantId: 'tenant-1',
        scopes: ['inference:answer'],
      },
      messages: [
        {
          messageId: 'action-turn',
          text: marker(
            result({
              actions: [{ capability: 'user.delete' }],
            }),
          ),
        },
        {
          messageId: 'citation-turn',
          text: marker(
            result({
              citations: [{ sourceId: 'source-1' }],
            }),
          ),
        },
      ],
    });

    expect(continuation?.completedTurns).toEqual([]);
  });
});
