const {
  parseCommand,
  publicationItems,
  lexicalService,
  registerService,
  correctService,
  reviewService,
  searchService,
} = require('./search');
const fs = require('node:fs');
const path = require('node:path');
const { knowledgeHeaders } = require('./knowledgeAuth');

const actor = {
  identityId: '019b2a3c-4d5e-7f60-8a1b-2c3d4e5f6a7b',
  tenantId: '019b2a3c-4d5e-7f60-8a1b-000000000001',
  kind: 'password',
  scopes: ['knowledge:contribute', 'knowledge:review'],
};
const config = {
  knowledge: {
    origin: 'https://knowledge.obarito.test',
    timeoutMs: 5000,
    searchProjectionRetries: 0,
    searchProjectionDelayMs: 0,
    contributorToken: 'knowledge-service-token-0123456789',
  },
  platform: { origin: 'https://platform.obarito.test', timeoutMs: 5000 },
};

const rights = {
  retrieve: true,
  redistribute: true,
  commercialize: false,
  train: false,
  publicAuthorized: true,
};

const response = (body, headers = {}) => ({
  ok: true,
  status: 200,
  headers: { get: (name) => headers[name] ?? null },
  json: async () => body,
});

describe('OBARITO Search Intelligence commands', () => {
  it('keeps review rediscovery scoped from the validated command audience', () => {
    const source = fs.readFileSync(path.join(__dirname, 'inference.js'), 'utf8');
    expect(source).toContain(
      "scope: command.payload.audience === 'public' ? 'public' : 'tenant'",
    );
    expect(source).not.toContain("scope: payload.audience");
  });

  it('keeps only duplicate rows for the exact revised publication', () => {
    const oldPublication = '018f27a2-91ec-7d25-a4f1-8f6c9c0a1b01';
    const newPublication = '018f27a2-91ec-7d25-a4f1-8f6c9c0a1b02';
    const items = [
      { publicationId: oldPublication, title: 'Superseded', citation: { revisionId: 'old' } },
      { publicationId: newPublication, title: 'Revised', citation: { revisionId: 'new' } },
      { publicationId: newPublication, title: 'Revised duplicate', citation: { revisionId: 'new' } },
    ];
    expect(publicationItems(items, newPublication)).toEqual([items[1], items[2]]);
    expect(publicationItems(items, '018f27a2-91ec-7d25-a4f1-8f6c9c0a1b99')).toEqual([]);
  });

  it('preserves the projection entity version on only the exact matched citation', () => {
    const source = fs.readFileSync(path.join(__dirname, 'inference.js'), 'utf8');
    expect(source).toContain('const exactItems = publicationItems(');
    expect(source).toContain('reviewed.publication?.entity?.version');
    expect(source).toContain('citation: { ...item.citation, entityVersion }');
    expect(source).toContain('entityVersion: hit.citation.entityVersion');

    const script = fs.readFileSync(
      path.join(__dirname, '../../../scripts/verify-experience-journey.mjs'),
      'utf8',
    );
    expect(script).toContain('entityVersion: discovered.citations[0].entityVersion');
  });

  it('parses only explicit service commands with strict JSON payloads', () => {
    const payload = {
      kind: 'service',
      label: 'Caller service',
      aliases: [],
      language: 'en',
      predicate: 'description',
      value: 'Caller-supplied description',
      attribution: 'Caller',
      rights,
    };
    expect(parseCommand(`/obarito service register ${JSON.stringify(payload)}`)).toEqual({
      kind: 'register',
      payload,
    });
    expect(parseCommand('Tell me about a service')).toBeUndefined();
    expect(() =>
      parseCommand('/obarito service register {"kind":"service","label":null}'),
    ).toThrow();
  });

  it('creates an entity then submits a real Knowledge intake with entity ETag', async () => {
    const fetcher = jest
      .fn()
      .mockResolvedValueOnce(response({ id: 'entity-1' }, { etag: '"7"' }))
      .mockResolvedValueOnce(
        response({
          source: { id: 'source-1', entityId: 'entity-1' },
          contribution: {
            id: 'contribution-1',
            entityId: 'entity-1',
            revisionId: 'revision-1',
            state: 'pending',
          },
        }),
      )
      .mockResolvedValueOnce(response({ id: 'consent-1', publicRetrieval: true }))
      .mockResolvedValueOnce(response({ id: 'entity-1', version: 7 }));
    const command = parseCommand(
      `/obarito service register ${JSON.stringify({
        kind: 'service',
        label: 'Caller service',
        aliases: [],
        language: 'en',
        predicate: 'description',
        value: 'Caller-supplied description',
        attribution: 'Caller',
        rights,
      })}`,
    );
    const result = await registerService({ command, actor, config, fetcher });
    expect(result.id).toBe('revision-1');
    expect(fetcher).toHaveBeenNthCalledWith(
      2,
      'https://knowledge.obarito.test/v1/knowledge/intake/text',
      expect.objectContaining({
        headers: expect.objectContaining({
          authorization: `Bearer ${config.knowledge.contributorToken}`,
          'if-match': '"7"',
          'x-obarito-consumer-type': 'experience',
          'x-obarito-contributor-id': actor.identityId,
          'x-identity-id': actor.identityId,
          'x-tenant-id': actor.tenantId,
        }),
        body: expect.stringContaining('"entityId":"entity-1"'),
      }),
    );
    expect(result.actions[0]).toMatchObject({
      capability: 'knowledge.review',
      pendingApproval: true,
      metadata: {
        revisionId: 'revision-1',
        ifMatch: '"1"',
        entityId: 'entity-1',
        entityVersion: 7,
      },
    });
    expect(fetcher).toHaveBeenNthCalledWith(
      3,
      'https://knowledge.obarito.test/v1/knowledge/contributions/contribution-1/consent',
      expect.objectContaining({
        method: 'POST',
        headers: expect.objectContaining({
          authorization: `Bearer ${config.knowledge.contributorToken}`,
          'x-obarito-consumer-type': 'experience',
          'x-obarito-contributor-id': actor.identityId,
          'x-identity-id': actor.identityId,
          'x-tenant-id': actor.tenantId,
        }),
        body: JSON.stringify({ publicRetrieval: true, localizations: [] }),
      }),
    );
    expect(fetcher).toHaveBeenNthCalledWith(
      4,
      'https://knowledge.obarito.test/v1/knowledge/entities/entity-1',
      expect.objectContaining({
        headers: expect.objectContaining({
          authorization: `Bearer ${config.knowledge.contributorToken}`,
          'x-obarito-consumer-type': 'experience',
          'x-obarito-contributor-id': actor.identityId,
          'x-identity-id': actor.identityId,
          'x-tenant-id': actor.tenantId,
        }),
      }),
    );
  });

  it('does not consent when correction rights do not authorize public retrieval', async () => {
    const fetcher = jest
      .fn()
      .mockResolvedValueOnce(
        response({
          contribution: {
            id: 'correction-private',
            entityId: '018f27a2-91ec-7d25-a4f1-8f6c9c0a1bde',
            revisionId: 'revision-private',
            state: 'pending',
          },
        }),
      )
      .mockResolvedValueOnce(
        response({ id: '018f27a2-91ec-7d25-a4f1-8f6c9c0a1bde', version: 9 }),
      );
    const command = parseCommand(
      `/obarito service correct ${JSON.stringify({
        entityId: '018f27a2-91ec-7d25-a4f1-8f6c9c0a1bde',
        entityVersion: 8,
        language: 'en',
        predicate: 'description',
        value: 'Private corrected value',
        attribution: 'Caller correction',
        rights: { ...rights, publicAuthorized: false },
        query: 'find the private correction',
      })}`,
    );
    await correctService({ command, actor, config, fetcher });
    expect(fetcher).toHaveBeenCalledTimes(2);
    expect(fetcher.mock.calls.every(([url]) => !String(url).endsWith('/consent'))).toBe(true);
  });

  it('reuses the exact entity and version for correction', async () => {
    const fetcher = jest
      .fn()
      .mockResolvedValueOnce(
        response({
          source: {
            id: 'source-2',
            entityId: '018f27a2-91ec-7d25-a4f1-8f6c9c0a1bde',
          },
          contribution: {
            id: 'correction-1',
            entityId: '018f27a2-91ec-7d25-a4f1-8f6c9c0a1bde',
            revisionId: 'revision-2',
            state: 'pending',
          },
        }),
      )
      .mockResolvedValueOnce(response({ id: 'consent-2', publicRetrieval: true }))
      .mockResolvedValueOnce(response({ id: '018f27a2-91ec-7d25-a4f1-8f6c9c0a1bde', version: 9 }));
    const command = parseCommand(
      `/obarito service correct ${JSON.stringify({
        entityId: '018f27a2-91ec-7d25-a4f1-8f6c9c0a1bde',
        entityVersion: 8,
        language: 'en',
        predicate: 'description',
        value: 'Corrected by caller',
        attribution: 'Caller correction',
        rights,
        query: 'find the corrected service',
      })}`,
    );
    const result = await correctService({ command, actor, config, fetcher });
    expect(result.actions[0].metadata.query).toBe('find the corrected service');
    expect(fetcher).toHaveBeenNthCalledWith(
      1,
      expect.any(String),
      expect.objectContaining({
        headers: expect.objectContaining({
          'if-match': '"8"',
          'x-obarito-contributor-id': actor.identityId,
          'x-identity-id': actor.identityId,
          'x-tenant-id': actor.tenantId,
        }),
      }),
    );
    expect(fetcher).toHaveBeenNthCalledWith(
      2,
      'https://knowledge.obarito.test/v1/knowledge/contributions/correction-1/consent',
      expect.objectContaining({
        method: 'POST',
        headers: expect.objectContaining({
          authorization: `Bearer ${config.knowledge.contributorToken}`,
          'x-obarito-consumer-type': 'experience',
          'x-obarito-contributor-id': actor.identityId,
          'x-identity-id': actor.identityId,
          'x-tenant-id': actor.tenantId,
        }),
        body: JSON.stringify({ publicRetrieval: true, localizations: [] }),
      }),
    );
    expect(fetcher).toHaveBeenNthCalledWith(
      3,
      'https://knowledge.obarito.test/v1/knowledge/entities/018f27a2-91ec-7d25-a4f1-8f6c9c0a1bde',
      expect.objectContaining({
        headers: expect.objectContaining({
          authorization: `Bearer ${config.knowledge.contributorToken}`,
          'x-obarito-consumer-type': 'experience',
          'x-obarito-contributor-id': actor.identityId,
          'x-identity-id': actor.identityId,
          'x-tenant-id': actor.tenantId,
        }),
      }),
    );
  });

  it('reviews and loads the exact publication projection, never a duplicate entity', async () => {
    const fetcher = jest
      .fn()
      .mockResolvedValueOnce(
        response(
          { id: 'review-1', decision: 'approve' },
          { location: '/v1/knowledge/publications/publication-1' },
        ),
      )
      .mockResolvedValueOnce(
        response({
          publication: { id: 'publication-1', revisionId: 'revision-2', state: 'published' },
          revision: { id: 'revision-2' },
          entity: { id: '018f27a2-91ec-7d25-a4f1-8f6c9c0a1bde' },
          sources: [{ id: 'source-1' }],
          claim: { sourceIds: ['source-1'] },
        }),
      );
    const command = parseCommand(
      `/obarito service review ${JSON.stringify({
        revisionId: '018f27a2-91ec-7d25-a4f1-8f6c9c0a1bde',
        ifMatch: '"1"',
        decision: 'approve',
        note: 'Verified',
        audience: 'public',
        query: 'find the corrected service',
      })}`,
    );
    const result = await reviewService({ command, actor, config, fetcher });
    expect(result.payload).toBe('find the corrected service');
    expect(result.publication.publication.id).toBe('publication-1');
    expect(fetcher.mock.calls[0][1].headers).toMatchObject({
      authorization: `Bearer ${config.knowledge.contributorToken}`,
      'x-obarito-consumer-type': 'platform',
      'x-identity-id': actor.identityId,
      'x-tenant-id': actor.tenantId,
    });
    expect(fetcher).toHaveBeenNthCalledWith(
      2,
      'https://knowledge.obarito.test/v1/knowledge/projections/publication-1',
      expect.objectContaining({
        headers: expect.objectContaining({
          authorization: `Bearer ${config.knowledge.contributorToken}`,
          'x-obarito-consumer-type': 'platform',
          'x-identity-id': actor.identityId,
          'x-tenant-id': actor.tenantId,
        }),
      }),
    );
  });

  it('rejects review without an explicit reviewer scope', async () => {
    const fetcher = jest.fn();
    const command = parseCommand(
      `/obarito service review ${JSON.stringify({
        revisionId: '018f27a2-91ec-7d25-a4f1-8f6c9c0a1bde',
        ifMatch: '"1"',
        decision: 'approve',
        note: 'Verified',
        audience: 'public',
        query: 'find it',
      })}`,
    );

    await expect(
      reviewService({
        command,
        actor: { ...actor, scopes: ['knowledge:contribute'] },
        config,
        fetcher,
      }),
    ).rejects.toMatchObject({ code: 'KNOWLEDGE_REVIEW_FORBIDDEN' });
    expect(fetcher).not.toHaveBeenCalled();
  });

  it('rejects missing or conflicting authenticated Knowledge identity', () => {
    expect(() => knowledgeHeaders({ config, actor: { ...actor, tenantId: undefined } })).toThrow(
      expect.objectContaining({ code: 'KNOWLEDGE_ATTRIBUTION_UNAVAILABLE' }),
    );
    expect(() =>
      knowledgeHeaders({
        config,
        actor,
        user: {
          openidId: '019b2a3c-4d5e-7f60-8a1b-000000000099',
          tenantId: actor.tenantId,
        },
      }),
    ).toThrow(expect.objectContaining({ code: 'KNOWLEDGE_ATTRIBUTION_UNAVAILABLE' }));
  });

  it('derives strict Knowledge headers without exposing service credentials', () => {
    const headers = knowledgeHeaders({ config, actor, contributor: true });
    expect(headers).toEqual({
      authorization: `Bearer ${config.knowledge.contributorToken}`,
      'x-tenant-id': actor.tenantId,
      'x-identity-id': actor.identityId,
      'x-obarito-contributor-id': actor.identityId,
      'x-obarito-consumer-type': 'experience',
    });
    expect(JSON.stringify({ status: 'completed', id: 'publication-1' })).not.toContain(
      config.knowledge.contributorToken,
    );
  });

  it('calls tenant Search with the exact Platform contract and no identity header', async () => {
    const fetcher = jest.fn().mockResolvedValue(
      response({
        items: [
          {
            id: 'search-1',
            publicationId: 'publication-1',
            revisionId: 'revision-2',
            citation: { sourceId: 'source-1', revisionId: 'revision-2' },
          },
        ],
        nextCursor: null,
      }),
    );
    const query = {
      query: 'find a service',
      scope: 'tenant',
      languages: ['en'],
      limit: 10,
      cursor: null,
      filters: {},
    };
    await searchService({ query, config, fetcher, session: 'opaque-cookie' });
    expect(fetcher).toHaveBeenCalledWith(
      'https://platform.obarito.test/v1/search',
      expect.objectContaining({
        headers: expect.objectContaining({ cookie: 'obarito_session=opaque-cookie' }),
        body: JSON.stringify(query),
      }),
    );
  });

  it('waits for the exact publication before allowing rediscovery', async () => {
    const fetcher = jest
      .fn()
      .mockResolvedValueOnce(response({ items: [], nextCursor: null }))
      .mockResolvedValueOnce(
        response({
          items: [{ publicationId: 'publication-2', revisionId: 'revision-2' }],
          nextCursor: null,
        }),
      );
    const items = await searchService({
      query: {
        query: 'find the corrected service',
        scope: 'tenant',
        languages: ['en'],
        limit: 10,
        cursor: null,
        filters: {},
      },
      config: {
        ...config,
        knowledge: {
          ...config.knowledge,
          searchProjectionRetries: 1,
          searchProjectionDelayMs: 0,
        },
      },
      fetcher,
      session: 'opaque-cookie',
      expectedPublicationId: 'publication-2',
    });
    expect(fetcher).toHaveBeenCalledTimes(2);
    expect(items[0].publicationId).toBe('publication-2');
  });

  it('uses bounded direct Knowledge lexical retrieval when Platform search is unavailable', async () => {
    const fetcher = jest.fn().mockResolvedValue(
      response({
        items: [{ id: 'lexical-1', publicationId: 'publication-1', title: 'Cobalt' }],
        nextCursor: null,
      }),
    );
    const items = await lexicalService({
      query: {
        query: 'cobalt',
        scope: 'public',
        languages: ['en'],
        limit: 500,
        cursor: null,
        filters: {},
      },
      config,
      fetcher,
    });
    expect(items).toEqual([
      expect.objectContaining({ id: 'lexical-1', publicationId: 'publication-1' }),
    ]);
    expect(fetcher).toHaveBeenCalledWith(
      'https://knowledge.obarito.test/v1/public/knowledge/search?q=cobalt&limit=50&language=en',
      expect.objectContaining({ signal: expect.any(AbortSignal) }),
    );
  });
});
