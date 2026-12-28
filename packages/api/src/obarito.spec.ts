import { validateObaritoActions, validatePersonalAction } from './obarito';

const policy = { account: true, scopes: ['inference:answer', 'knowledge:contribute'] };

describe('OBARITO conversational action policy', () => {
  it('accepts bounded, scoped, approval-gated contribution actions', () => {
    const action = {
      capability: 'knowledge.contribution.prepare',
      version: '1' as const,
      pendingApproval: true,
      metadata: {
        language: 'en',
        predicate: 'Reviewed fact',
        value: 'The fact is verified.',
      },
    };
    expect(validateObaritoActions([action], policy)).toEqual([action]);
  });

  it.each([[{ ...policy, account: false }], [{ ...policy, scopes: ['inference:answer'] }]])(
    'rejects an unavailable account capability or scope',
    (blocked) => {
      expect(
        validateObaritoActions(
          [
            {
              capability: 'knowledge.contribution.consent',
              version: '1',
              pendingApproval: true,
              metadata: { publicRetrieval: true },
            },
          ],
          blocked,
        ),
      ).toBeUndefined();
    },
  );

  it('rejects unapproved mutations and identity or credential overrides', () => {
    expect(
      validateObaritoActions(
        [
          {
            capability: 'knowledge.contribution.prepare',
            version: '1',
            pendingApproval: false,
            metadata: {},
          },
        ],
        policy,
      ),
    ).toBeUndefined();
    expect(
      validateObaritoActions(
        [
          {
            capability: 'knowledge.contribution.prepare',
            version: '1',
            pendingApproval: true,
            metadata: { tenantId: 'forged' },
          },
        ],
        policy,
      ),
    ).toBeUndefined();
  });

  it.each([
    'personal.context.get',
    'personal.profile.get',
    'personal.profile.set',
    'assistant.profile.get',
    'assistant.profile.set',
    'memory.list',
    'memory.save',
    'memory.revoke',
    'memory.restore',
    'task.create',
    'task.find',
    'task.update',
    'document.store',
    'document.retrieve',
    'conversation.find',
    'conversation.output.retrieve',
    'contribution.draft',
    'contribution.consent',
    'contribution.list',
    'contribution.publish',
    'contribution.review',
    'contribution.withdraw',
  ])('allows the pinned Platform operation %s', (operation) => {
    const action = { operationId: 'operation-1', operation, arguments: {} };
    expect(validatePersonalAction(action)).toEqual(action);
  });

  it('rejects unknown personal operations and injected identities', () => {
    expect(
      validatePersonalAction({
        operationId: 'operation-1',
        operation: 'memory.delete-all',
        arguments: {},
      }),
    ).toBeUndefined();
    expect(
      validatePersonalAction({
        operationId: 'operation-1',
        operation: 'memory.save',
        arguments: { actorId: 'forged' },
      }),
    ).toBeUndefined();
  });
});
