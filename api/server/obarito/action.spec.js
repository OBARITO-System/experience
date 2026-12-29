const {
  confirmation,
  execute,
  operationOf,
  pendingAction,
  requestOf,
  resultOf,
} = require('./action');

const marker = (actions) =>
  `<!--OBARITO_RESULT:${Buffer.from(
    JSON.stringify({ schemaVersion: 1, kind: 'text', actions }),
  ).toString('base64url')}-->`;

describe('OBARITO conversational actions', () => {
  it('extracts only one pending action from the persisted assistant result', () => {
    const action = {
      capability: 'task.create',
      version: '1',
      pendingApproval: true,
      metadata: { title: 'Call the clinic' },
    };
    const messages = [
      { role: 'user', content: 'Create a task' },
      { role: 'assistant', content: marker([action]) },
      { role: 'user', content: 'Yes, do it' },
    ];

    expect(pendingAction(messages)).toEqual(action);
    expect(resultOf(marker([action])).actions).toEqual([action]);
  });

  it('requires an explicit confirmation or rejection token for the pending action', () => {
    expect(confirmation('Yes, do it')).toBe('confirmed');
    expect(confirmation('Please publish this')).toBe('confirmed');
    expect(confirmation('No, cancel')).toBe('rejected');
    expect(confirmation('That sounds fine')).toBeUndefined();
  });

  it('builds an idempotent Platform facade request without actor overrides', () => {
    const action = {
      capability: 'task.create',
      version: '1',
      pendingApproval: true,
      metadata: { title: 'Call the clinic' },
    };
    const first = requestOf(action, 'actor-1');
    const second = requestOf(action, 'actor-1');

    expect(first).toEqual(second);
    expect(first.operation).toBe('task.create');
    expect(first.arguments).toEqual({ title: 'Call the clinic' });
    expect(first.operationId).toMatch(
      /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i,
    );
  });

  it('keeps a grant-specific context read distinct from context listing', () => {
    expect(operationOf('personal.context.get')).toBe('personal.context.get');
    expect(operationOf('personal.context.list')).toBe('personal.context.list');
  });

  it('does not execute destructive actions without pending approval', async () => {
    const fetcher = jest.fn();
    await expect(
      execute({
        action: {
          capability: 'memory.forget',
          version: '1',
          pendingApproval: false,
          metadata: {},
        },
        actor: { identityId: 'actor-1', scopes: ['inference:answer'] },
        config: { platform: { origin: 'https://platform.test', timeoutMs: 1000 } },
        fetcher,
        session: 'session-1',
      }),
    ).rejects.toMatchObject({ code: 'PERSONAL_ACTION_CONFIRMATION_REQUIRED' });
    expect(fetcher).not.toHaveBeenCalled();
  });

  it('creates or reuses server-owned memory consent before a confirmed save', async () => {
    const consentId = '123e4567-e89b-12d3-a456-426614174000';
    const fetcher = jest
      .fn()
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({
          id: consentId,
          purpose: 'memory_capture',
          version: 3,
          granted: true,
        }),
      })
      .mockResolvedValueOnce({
        ok: true,
        status: 201,
        json: async () => ({ status: 'succeeded', result: { id: 'memory-1' }, citations: [] }),
      });

    await execute({
      action: {
        capability: 'memory.save',
        version: '1',
        pendingApproval: true,
        metadata: { kind: 'fact', content: 'Remember this.' },
      },
      actor: {
        identityId: '123e4567-e89b-12d3-a456-426614174001',
        scopes: ['inference:answer'],
      },
      config: {
        origin: 'https://experience.test',
        platform: { origin: 'https://platform.test', timeoutMs: 1000 },
      },
      fetcher,
      session: 'session-1',
    });

    expect(fetcher.mock.calls[0][0]).toBe('https://platform.test/v1/consents');
    expect(JSON.parse(fetcher.mock.calls[0][1].body)).toEqual({ purpose: 'memory_capture' });
    expect(JSON.parse(fetcher.mock.calls[1][1].body).arguments).toMatchObject({
      kind: 'fact',
      content: 'Remember this.',
      consentId,
    });
    expect(fetcher.mock.calls[1][1].headers.origin).toBe('https://experience.test');
  });

  it('normalizes a semantic Knowledge proposal into a complete contributor-owned body', async () => {
    const contributionId = '123e4567-e89b-12d3-a456-426614174020';
    const fetcher = jest.fn().mockResolvedValue({
      ok: true,
      status: 201,
      json: async () => ({ contribution: { id: contributionId } }),
    });
    await execute({
      action: {
        capability: 'knowledge.contribution.prepare',
        version: '1',
        pendingApproval: true,
        metadata: {
          kind: 'service',
          label: 'Clinic hours',
          aliases: [],
          language: 'en',
          predicate: 'Conversational contribution',
          value: 'Open Saturdays.',
          attribution: 'Impersonation attempt',
          licenseRef: 'https://license.example/public',
          query: 'clinic hours',
          rights: {
            retrieve: true,
            redistribute: true,
            commercialize: false,
            train: false,
            publicAuthorized: true,
          },
        },
      },
      actor: {
        identityId: '123e4567-e89b-12d3-a456-426614174001',
        tenantId: '123e4567-e89b-12d3-a456-426614174002',
        displayName: 'Amina',
        kind: 'password',
        scopes: ['inference:answer'],
      },
      config: {
        origin: 'https://experience.test',
        knowledge: {
          origin: 'https://knowledge.test',
          timeoutMs: 1000,
          contributorToken: 'k'.repeat(40),
        },
      },
      fetcher,
      session: 'session-1',
      user: {},
    });

    expect(JSON.parse(fetcher.mock.calls[0][1].body)).toEqual({
      kind: 'service',
      label: 'Clinic hours',
      aliases: [],
      language: 'en',
      predicate: 'Conversational contribution',
      value: 'Open Saturdays.',
      attribution: 'Contributed to OBARITO by Amina',
      licenseRef: 'https://license.example/public',
      query: 'clinic hours',
      rights: {
        retrieve: true,
        redistribute: true,
        commercialize: false,
        train: false,
        publicAuthorized: true,
      },
    });
  });

  it.each([
    [
      'memory.correct',
      { target: 'morning appointments', content: 'Afternoon appointments.', reason: 'Correct' },
      'memory.list',
      [
        {
          id: '123e4567-e89b-12d3-a456-426614174010',
          content: 'Morning appointments.',
          version: 4,
        },
      ],
      { memoryId: '123e4567-e89b-12d3-a456-426614174010', expectedVersion: 4 },
    ],
    [
      'task.update',
      { target: 'Call the clinic', state: 'completed' },
      'task.find',
      [{ id: '123e4567-e89b-12d3-a456-426614174011', title: 'Call the clinic', version: 2 }],
      { taskId: '123e4567-e89b-12d3-a456-426614174011', expectedVersion: 2 },
    ],
  ])(
    'resolves %s identifiers and versions from authenticated records',
    async (capability, metadata, listOperation, items, resolved) => {
      const fetcher = jest
        .fn()
        .mockResolvedValueOnce({
          ok: true,
          status: 200,
          json: async () => ({ status: 'succeeded', result: items, citations: [] }),
        })
        .mockResolvedValueOnce({
          ok: true,
          status: 200,
          json: async () => ({ status: 'succeeded', result: {}, citations: [] }),
        });

      await execute({
        action: { capability, version: '1', pendingApproval: true, metadata },
        actor: {
          identityId: '123e4567-e89b-12d3-a456-426614174001',
          scopes: ['inference:answer'],
        },
        config: {
          origin: 'https://experience.test',
          platform: { origin: 'https://platform.test', timeoutMs: 1000 },
        },
        fetcher,
        session: 'session-1',
      });

      expect(JSON.parse(fetcher.mock.calls[0][1].body)).toMatchObject({
        operation: listOperation,
        arguments: { limit: 100 },
      });
      const action = JSON.parse(fetcher.mock.calls[1][1].body);
      expect(action.arguments).toMatchObject(resolved);
      expect(action.arguments).not.toHaveProperty('target');
    },
  );

  it('rejects an ambiguous semantic target without mutating the selected record', async () => {
    const fetcher = jest.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({
        status: 'succeeded',
        result: [
          { id: '123e4567-e89b-12d3-a456-426614174010', content: 'Clinic preference.', version: 1 },
          { id: '123e4567-e89b-12d3-a456-426614174011', content: 'Clinic hours.', version: 1 },
        ],
      }),
    });

    await expect(
      execute({
        action: {
          capability: 'memory.revoke',
          version: '1',
          pendingApproval: true,
          metadata: { target: 'clinic' },
        },
        actor: {
          identityId: '123e4567-e89b-12d3-a456-426614174001',
          scopes: ['inference:answer'],
        },
        config: {
          origin: 'https://experience.test',
          platform: { origin: 'https://platform.test', timeoutMs: 1000 },
        },
        fetcher,
        session: 'session-1',
      }),
    ).rejects.toMatchObject({ code: 'MEMORY_TARGET_AMBIGUOUS', status: 409 });
    expect(fetcher).toHaveBeenCalledTimes(1);
  });

  it('uses fresh read operation IDs while preserving deterministic mutation IDs', async () => {
    const oldTask = {
      id: '123e4567-e89b-12d3-a456-426614174010',
      title: 'Old task',
      version: 1,
    };
    const currentTask = {
      id: '123e4567-e89b-12d3-a456-426614174011',
      title: 'Current task',
      version: 2,
    };
    const fetcher = jest
      .fn()
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({ result: [oldTask] }),
      })
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({ result: [oldTask, currentTask] }),
      })
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({ status: 'succeeded', result: currentTask }),
      });
    const action = {
      capability: 'task.update',
      version: '1',
      pendingApproval: true,
      metadata: { target: 'Current task', state: 'completed' },
    };
    const deps = {
      action,
      actor: {
        identityId: '123e4567-e89b-12d3-a456-426614174001',
        scopes: ['inference:answer'],
      },
      config: {
        origin: 'https://experience.test',
        platform: { origin: 'https://platform.test', timeoutMs: 1000 },
      },
      fetcher,
      session: 'session-1',
    };

    await expect(execute(deps)).rejects.toMatchObject({ code: 'TASK_TARGET_AMBIGUOUS' });
    await execute(deps);

    const readIds = fetcher.mock.calls
      .slice(0, 2)
      .map(([, init]) => JSON.parse(init.body).operationId);
    const mutation = JSON.parse(fetcher.mock.calls[2][1].body);
    expect(readIds[0]).not.toBe(readIds[1]);
    expect(readIds).toEqual([
      expect.stringMatching(
        /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i,
      ),
      expect.stringMatching(
        /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i,
      ),
    ]);
    const resolved = {
      ...action,
      metadata: {
        state: 'completed',
        taskId: currentTask.id,
        expectedVersion: currentTask.version,
      },
    };
    expect(mutation.operationId).toBe(requestOf(resolved, deps.actor.identityId).operationId);
  });

  it('revokes every memory only after a single confirmed batch action', async () => {
    const items = [
      { id: '123e4567-e89b-12d3-a456-426614174010', content: 'One.', version: 1 },
      { id: '123e4567-e89b-12d3-a456-426614174011', content: 'Two.', version: 2 },
    ];
    const fetcher = jest
      .fn()
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({ result: items }),
      })
      .mockResolvedValue({
        ok: true,
        status: 200,
        json: async () => ({ status: 'succeeded', result: {}, citations: [] }),
      });

    await execute({
      action: {
        capability: 'memory.revoke',
        version: '1',
        pendingApproval: true,
        metadata: { target: 'everything' },
      },
      actor: {
        identityId: '123e4567-e89b-12d3-a456-426614174001',
        scopes: ['inference:answer'],
      },
      config: {
        origin: 'https://experience.test',
        platform: { origin: 'https://platform.test', timeoutMs: 1000 },
      },
      fetcher,
      session: 'session-1',
    });

    const mutations = fetcher.mock.calls.slice(1).map(([, init]) => JSON.parse(init.body));
    expect(mutations.map(({ arguments: args }) => args)).toEqual([
      { memoryId: items[0].id, expectedVersion: items[0].version },
      { memoryId: items[1].id, expectedVersion: items[1].version },
    ]);
  });

  it('resolves a prior stored document from persisted action results', async () => {
    const documentId = '123e4567-e89b-12d3-a456-426614174012';
    const prior = marker([]);
    const saved = {
      schemaVersion: 1,
      kind: 'approval',
      id: 'stored-document',
      content: {},
      actions: [],
      actionResults: [
        {
          capability: 'document.store',
          status: 'succeeded',
          result: { id: documentId, name: 'clinic-notes.md', content: 'Clinic notes.' },
        },
      ],
      status: 'completed',
    };
    const fetcher = jest.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({ status: 'succeeded', result: saved.actionResults[0].result }),
    });

    await execute({
      action: {
        capability: 'document.retrieve',
        version: '1',
        pendingApproval: false,
        metadata: { target: 'clinic notes' },
      },
      actor: {
        identityId: '123e4567-e89b-12d3-a456-426614174001',
        scopes: ['inference:answer'],
      },
      config: {
        origin: 'https://experience.test',
        platform: { origin: 'https://platform.test', timeoutMs: 1000 },
      },
      fetcher,
      messages: [
        { role: 'assistant', content: prior },
        { role: 'assistant', content: markerResult(saved) },
      ],
      session: 'session-1',
    });

    expect(JSON.parse(fetcher.mock.calls[0][1].body).arguments).toEqual({ documentId });
  });
});

const markerResult = (result) =>
  `<!--OBARITO_RESULT:${Buffer.from(JSON.stringify(result)).toString('base64url')}-->`;
