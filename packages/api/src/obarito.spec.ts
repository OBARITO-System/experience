import { validateObaritoActions, validatePersonalAction } from './obarito';

const policy = { account: true, scopes: ['inference:answer', 'knowledge:contribute'] };
const id = '123e4567-e89b-12d3-a456-426614174000';
const version = 1;
const argumentsByOperation: Record<string, Record<string, unknown>> = {
  'personal.context.get': { grantId: id, purpose: 'automatic_assistant_context' },
  'personal.context.list': {},
  'personal.context.revoke': { grantId: id, expectedVersion: version },
  'personal.profile.get': {},
  'personal.profile.set': { displayName: 'Person', selfIntroduction: '' },
  'assistant.profile.get': {},
  'assistant.profile.set': {
    displayName: 'OBARITO',
    responseStyle: 'balanced',
    language: 'en',
    usePersonalMemory: true,
  },
  'memory.list': { limit: 50 },
  'memory.save': {
    kind: 'fact',
    content: 'Remember this.',
    consentId: id,
  },
  'memory.correct': {
    memoryId: id,
    expectedVersion: version,
    content: 'Corrected.',
    reason: 'User correction.',
  },
  'memory.revoke': { memoryId: id, expectedVersion: version },
  'memory.restore': { memoryId: id, expectedVersion: version },
  'task.create': { title: 'Follow up' },
  'task.find': { limit: 50 },
  'task.update': { taskId: id, expectedVersion: version, title: 'Updated' },
  'document.store': {
    name: 'note.txt',
    mediaType: 'text/plain',
    content: 'Note',
    provenance: {},
  },
  'document.retrieve': { documentId: id },
  'conversation.find': { limit: 50 },
  'conversation.output.retrieve': { outputId: id },
  'contribution.draft': { title: 'Fact', content: 'Verified.', consentId: id, consentRevision: 1 },
  'contribution.consent': { consentId: id, consentRevision: 1 },
  'contribution.list': {},
  'contribution.publish': {
    contributionId: id,
    expectedVersion: version,
    publicationId: id,
    revisionId: id,
  },
  'contribution.review': {
    contributionId: id,
    expectedVersion: version,
    revisionId: id,
    content: 'Reviewed.',
    reason: 'Verified correction.',
  },
  'contribution.withdraw': {
    contributionId: id,
    expectedVersion: version,
    reason: 'User request.',
  },
};

describe('OBARITO conversational action policy', () => {
  it('translates Intelligence semantic proposals into approval-gated actions', () => {
    expect(
      validateObaritoActions(
        [
          {
            schemaVersion: '1.0.0',
            type: 'task.propose',
            actionId: 'task-action-1',
            resourceRoot: '/api/platform/tasks',
            title: 'Call the clinic',
            text: 'Call tomorrow morning.',
            citations: [],
          },
          {
            schemaVersion: '1.0.0',
            type: 'memory.propose',
            actionId: 'memory-action-1',
            resourceRoot: '/api/platform/memory',
            title: 'Remember appointment preference',
            text: 'Prefers morning appointments.',
            citations: [],
          },
        ],
        policy,
      ),
    ).toEqual([
      {
        capability: 'task.create',
        version: '1',
        pendingApproval: true,
        metadata: { title: 'Call the clinic', note: 'Call tomorrow morning.' },
      },
      {
        capability: 'memory.save',
        version: '1',
        pendingApproval: true,
        metadata: { kind: 'fact', content: 'Prefers morning appointments.' },
      },
    ]);
  });

  it('keeps unsupported workspace actions and unapproved publication outside execution', () => {
    expect(
      validateObaritoActions(
        [
          {
            schemaVersion: '1.0.0',
            type: 'workspace.propose',
            actionId: 'workspace-action-1',
            resourceRoot: '/api/platform/workspace',
            title: 'Create report',
            text: 'Create a report.',
            citations: [],
          },
        ],
        policy,
      ),
    ).toBeUndefined();
    expect(
      validateObaritoActions(
        [
          {
            schemaVersion: '1.0.0',
            type: 'contribution.propose',
            actionId: 'contribution-action-1',
            resourceRoot: '/api/platform/contributor',
            title: 'Clinic hours',
            text: 'Open on Saturdays.',
            language: 'en',
            consentRequested: true,
            evidenceIds: ['fixture-source:fixture-revision'],
            citations: [],
          },
        ],
        policy,
      ),
    ).toBeUndefined();
  });

  it('translates provider contributions with the complete public-rights contract', () => {
    expect(
      validateObaritoActions(
        [
          {
            schemaVersion: '1.0.0',
            type: 'contribution.propose',
            actionId: 'contribution-action-1',
            resourceRoot: '/api/platform/contributor',
            title: 'Clinic hours',
            text: 'Open on Saturdays.',
            language: 'en',
            consentRequested: false,
            evidenceIds: ['fixture-source:fixture-revision'],
            citations: [],
          },
        ],
        policy,
      ),
    ).toEqual([
      {
        capability: 'knowledge.contribution.prepare',
        version: '1',
        pendingApproval: true,
        metadata: {
          proposalId: 'contribution-action-1',
          kind: 'service',
          label: 'Clinic hours',
          aliases: [],
          language: 'en',
          predicate: 'Conversational contribution',
          value: 'Open on Saturdays.',
          rights: {
            retrieve: true,
            redistribute: false,
            commercialize: false,
            train: false,
            publicAuthorized: false,
          },
        },
      },
    ]);
  });

  it('derives Bengali provider contribution language from dominant content when defaulted to en', () => {
    const content = 'মিরপুর ক্লিনিক প্রতি শনিবার বিনামূল্যে আর্সেনিক পরীক্ষা করে।';
    const actions = validateObaritoActions(
      [
        {
          schemaVersion: '1.0.0',
          type: 'contribution.propose',
          actionId: 'contribution-action-bn',
          resourceRoot: '/api/platform/contributor',
          title: 'মিরপুর ক্লিনিক',
          text: content,
          language: 'en',
          consentRequested: false,
          evidenceIds: ['fixture-source:fixture-revision'],
          citations: [],
        },
      ],
      policy,
    );

    expect(actions?.[0]).toMatchObject({
      capability: 'knowledge.contribution.prepare',
      metadata: { language: 'bn', value: content },
    });
  });

  it.each([
    ['memory.propose', '/api/platform/memory', 'correct', 'morning appointments', 'memory.correct'],
    ['memory.propose', '/api/platform/memory', 'forget', 'morning appointments', 'memory.revoke'],
    ['task.propose', '/api/platform/tasks', 'update', 'clinic task', 'task.update'],
    ['task.propose', '/api/platform/tasks', 'complete', 'clinic task', 'task.update'],
    ['document.propose', '/api/platform/assets', 'retrieve', 'clinic note', 'document.retrieve'],
  ])(
    'translates a semantic %s %s operation without server identifiers',
    (type, resourceRoot, operation, target, capability) => {
      const [action] =
        validateObaritoActions(
          [
            {
              schemaVersion: '1.0.0',
              type,
              actionId: 'action-1',
              resourceRoot,
              operation,
              target,
              title: 'Update',
              text: 'Updated description.',
              citations: [],
            },
          ],
          policy,
        ) ?? [];
      expect(action).toMatchObject({ capability, pendingApproval: true });
      expect(JSON.stringify(action)).toContain(target);
      expect(JSON.stringify(action)).not.toMatch(/expectedVersion|memoryId|taskId|documentId/);
    },
  );

  it('preserves the approval-gated Knowledge review action and metadata', () => {
    const action = {
      capability: 'knowledge.review',
      version: '1' as const,
      pendingApproval: true,
      metadata: {
        revisionId: 'revision-1',
        ifMatch: '"1"',
        entityId: '123e4567-e89b-12d3-a456-426614174000',
        entityVersion: 7,
      },
    };
    expect(validateObaritoActions([action], policy)).toEqual([action]);
    expect(validateObaritoActions([action], { ...policy, account: false })).toBeUndefined();
  });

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

  it('rejects guest contribution and defers entitlement to the authorized service', () => {
    const action = {
      capability: 'knowledge.contribution.consent',
      version: '1',
      pendingApproval: true,
      metadata: { publicRetrieval: true },
    };
    expect(validateObaritoActions([action], { ...policy, account: false })).toBeUndefined();
    expect(validateObaritoActions([action], { ...policy, scopes: ['inference:answer'] })).toEqual([
      action,
    ]);
  });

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

  it.each(Object.entries(argumentsByOperation))(
    'allows the pinned Platform operation %s',
    (operation, args) => {
      const action = { operationId: id, operation, arguments: args };
      expect(validatePersonalAction(action)).toEqual(action);
    },
  );

  it('rejects unknown personal operations and injected identities', () => {
    expect(
      validatePersonalAction({
        operationId: id,
        operation: 'memory.delete-all',
        arguments: {},
      }),
    ).toBeUndefined();
    expect(
      validatePersonalAction({
        operationId: id,
        operation: 'memory.save',
        arguments: { ...argumentsByOperation['memory.save'], actorId: 'forged' },
      }),
    ).toBeUndefined();
  });

  it('rejects blank semantic proposals and mutation reasons', () => {
    expect(
      validateObaritoActions(
        [
          {
            schemaVersion: '1.0.0',
            type: 'task.propose',
            actionId: 'blank-task-action',
            resourceRoot: '/api/platform/tasks',
            title: ' ',
            text: 'Visible proposal',
            citations: [],
          },
        ],
        policy,
      ),
    ).toBeUndefined();
    for (const operation of [
      'memory.correct',
      'contribution.review',
      'contribution.withdraw',
    ]) {
      expect(
        validatePersonalAction({
          operationId: id,
          operation,
          arguments: {
            ...argumentsByOperation[operation],
            reason: ' ',
          },
        }),
      ).toBeUndefined();
    }
  });
});
