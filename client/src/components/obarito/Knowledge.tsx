import { useMemo, useState } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import { Button, Input, OGDialog, OGDialogTemplate, Textarea } from '@librechat/client';
import type { RefObject } from 'react';
import { useLocalize } from '~/hooks';

const resourceOptions = [
  ['entity', 'com_obarito_entity'],
  ['claims', 'com_obarito_claims'],
  ['source', 'com_obarito_source'],
  ['revision', 'com_obarito_revision'],
  ['review', 'com_obarito_review'],
  ['publication', 'com_obarito_publication'],
  ['projection', 'com_obarito_projection'],
  ['correction', 'com_obarito_correction'],
  ['search', 'com_obarito_search'],
] as const;

const decisionOptions = [
  ['approve', 'com_obarito_approve'],
  ['request_changes', 'com_obarito_request_changes'],
  ['reject', 'com_obarito_reject'],
] as const;

const audienceOptions = [
  ['private', 'com_obarito_private'],
  ['restricted', 'com_obarito_restricted'],
  ['public', 'com_obarito_public'],
] as const;

type Resource =
  | 'entity'
  | 'claims'
  | 'source'
  | 'revision'
  | 'review'
  | 'publication'
  | 'projection'
  | 'correction'
  | 'search';

type ReadResult = {
  value: unknown;
  etag?: string;
};

const paths: Record<Resource, (id: string) => string> = {
  entity: (id) => `/api/obarito/knowledge/entities/${id}`,
  claims: (id) => `/api/obarito/knowledge/entities/${id}/claims`,
  source: (id) => `/api/obarito/knowledge/sources/${id}`,
  revision: (id) => `/api/obarito/knowledge/revisions/${id}`,
  review: (id) => `/api/obarito/knowledge/reviews/${id}`,
  publication: (id) => `/api/obarito/knowledge/publications/${id}`,
  projection: (id) => `/api/obarito/knowledge/projections/${id}`,
  correction: (id) => `/api/obarito/knowledge/entities/${id}`,
  search: () => '/api/platform/search',
};

async function read(resource: Resource, id: string): Promise<ReadResult> {
  if (resource === 'search') {
    const response = await fetch(paths.search(id), {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        query: id,
        scope: 'tenant',
        languages: ['en'],
        limit: 10,
        cursor: null,
        filters: {},
      }),
    });
    if (!response.ok) throw new Error('Search unavailable');
    return { value: await response.json() };
  }
  const response = await fetch(paths[resource](encodeURIComponent(id)), {
    credentials: 'same-origin',
  });
  if (!response.ok) throw new Error('Knowledge unavailable');
  return { value: await response.json(), etag: response.headers.get('etag') ?? undefined };
}

async function mutate(path: string, body: Record<string, unknown>, etag?: string) {
  const headers: Record<string, string> = {
    'content-type': 'application/json',
    'idempotency-key': crypto.randomUUID(),
  };
  if (etag) headers['if-match'] = etag;
  const response = await fetch(path, {
    method: 'POST',
    credentials: 'same-origin',
    headers,
    body: JSON.stringify(body),
  });
  if (!response.ok) throw new Error('Knowledge mutation unavailable');
  return response.json();
}

export default function Knowledge({
  open,
  onOpenChange,
  triggerRef,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  triggerRef?: RefObject<HTMLButtonElement | null>;
}) {
  const localize = useLocalize();
  const [resource, setResource] = useState<Resource>('entity');
  const [id, setId] = useState('');
  const [decision, setDecision] = useState('approve');
  const [note, setNote] = useState('');
  const [audience, setAudience] = useState('private');
  const [reason, setReason] = useState('');
  const [correctionPredicate, setCorrectionPredicate] = useState('description');
  const [correctionValue, setCorrectionValue] = useState('');
  const query = useQuery({
    queryKey: ['obarito', 'knowledge', resource, id],
    queryFn: () => read(resource, id),
    enabled: false,
    retry: false,
  });
  const mutation = useMutation({
    mutationFn: () => {
      if (resource === 'revision') {
        return mutate(
          `/api/obarito/knowledge/revisions/${encodeURIComponent(id)}/reviews`,
          { decision, note, audience },
          query.data?.etag,
        );
      }
      if (resource === 'publication') {
        return mutate(
          `/api/obarito/knowledge/publications/${encodeURIComponent(id)}/withdraw`,
          { reason },
          query.data?.etag,
        );
      }
      if (resource === 'correction') {
        return mutate(
          '/api/obarito/knowledge/intake/text',
          {
            entityId: id,
            language: 'en',
            predicate: correctionPredicate,
            value: correctionValue,
            attribution: 'Contributor correction',
            rights: {
              retrieve: true,
              redistribute: true,
              commercialize: false,
              train: false,
              publicAuthorized: false,
            },
          },
          query.data?.etag,
        );
      }
      return Promise.reject(new Error('Unsupported mutation'));
    },
    onSuccess: () => query.refetch(),
  });
  const error = query.isError || mutation.isError;
  const body = useMemo(
    () => (query.data ? JSON.stringify(query.data.value, null, 2) : ''),
    [query.data],
  );
  const searchItems =
    resource === 'search' &&
    query.data?.value &&
    typeof query.data.value === 'object' &&
    Array.isArray((query.data.value as { items?: unknown[] }).items)
      ? ((query.data.value as { items: Array<Record<string, unknown>> }).items ?? [])
      : undefined;

  return (
    <OGDialog open={open} onOpenChange={onOpenChange} triggerRef={triggerRef}>
      <OGDialogTemplate
        title={localize('com_obarito_knowledge')}
        description={localize('com_obarito_knowledge_description')}
        className="max-w-2xl"
        size="roomy"
        footerClassName="hidden"
        showCancelButton={false}
        main={
          <div className="space-y-4">
            <div className="grid gap-3 sm:grid-cols-[11rem_1fr]">
              <label className="space-y-1 text-sm">
                <span>{localize('com_obarito_knowledge_type')}</span>
                <select
                  className="border-border-medium bg-presentation text-text-primary w-full rounded-md border px-3 py-2"
                  value={resource}
                  onChange={(event) => setResource(event.target.value as Resource)}
                >
                  {resourceOptions.map(([value, label]) => (
                    <option key={value} value={value}>
                      {localize(label)}
                    </option>
                  ))}
                </select>
              </label>
              <label className="space-y-1 text-sm">
                <span>{localize('com_obarito_knowledge_id')}</span>
                <Input value={id} onChange={(event) => setId(event.target.value)} />
              </label>
            </div>
            <Button
              type="button"
              variant="submit"
              disabled={!id.trim() || query.isFetching}
              onClick={() => query.refetch()}
            >
              {localize('com_obarito_knowledge_load')}
            </Button>
            {error && (
              <p role="alert" className="text-status-error text-sm">
                {localize('com_obarito_knowledge_unavailable')}
              </p>
            )}
            {body &&
              (searchItems ? (
                <ul className="space-y-3">
                  {searchItems.map((item, index) => (
                    <li
                      key={String(item.id ?? index)}
                      className="border-border-medium rounded-md border p-3"
                    >
                      <p className="font-medium">{String(item.title ?? '')}</p>
                      <p className="text-text-secondary mt-1 text-sm">
                        {String(item.snippet ?? '')}
                      </p>
                      <p className="text-text-secondary mt-1 text-xs">
                        {JSON.stringify(item.citation)}
                      </p>
                    </li>
                  ))}
                </ul>
              ) : (
                <pre className="border-border-medium bg-surface-secondary max-h-80 overflow-auto rounded-md border p-3 text-xs break-words whitespace-pre-wrap">
                  {body}
                </pre>
              ))}
            {query.data && resource === 'revision' && (
              <div className="border-border-medium space-y-3 rounded-md border p-3">
                <label className="space-y-1 text-sm">
                  <span>{localize('com_obarito_knowledge_review')}</span>
                  <select
                    className="border-border-medium bg-presentation w-full rounded-md border px-3 py-2"
                    value={decision}
                    onChange={(event) => setDecision(event.target.value)}
                  >
                    {decisionOptions.map(([value, label]) => (
                      <option key={value} value={value}>
                        {localize(label)}
                      </option>
                    ))}
                  </select>
                </label>
                <Textarea
                  aria-label={localize('com_obarito_knowledge_note')}
                  value={note}
                  onChange={(event) => setNote(event.target.value)}
                />
                <label className="space-y-1 text-sm">
                  <span>{localize('com_obarito_knowledge_audience')}</span>
                  <select
                    className="border-border-medium bg-presentation w-full rounded-md border px-3 py-2"
                    value={audience}
                    onChange={(event) => setAudience(event.target.value)}
                  >
                    {audienceOptions.map(([value, label]) => (
                      <option key={value} value={value}>
                        {localize(label)}
                      </option>
                    ))}
                  </select>
                </label>
                <Button
                  type="button"
                  disabled={!query.data.etag || !note.trim() || mutation.isLoading}
                  onClick={() => mutation.mutate()}
                >
                  {localize('com_obarito_knowledge_submit_review')}
                </Button>
              </div>
            )}
            {query.data && resource === 'correction' && (
              <div className="border-border-medium space-y-3 rounded-md border p-3">
                <label className="space-y-1 text-sm">
                  <span>{localize('com_obarito_knowledge_predicate')}</span>
                  <Input
                    value={correctionPredicate}
                    onChange={(event) => setCorrectionPredicate(event.target.value)}
                  />
                </label>
                <Textarea
                  aria-label={localize('com_obarito_knowledge_correction')}
                  value={correctionValue}
                  onChange={(event) => setCorrectionValue(event.target.value)}
                />
                <Button
                  type="button"
                  disabled={
                    !query.data.etag ||
                    !correctionPredicate.trim() ||
                    !correctionValue.trim() ||
                    mutation.isLoading
                  }
                  onClick={() => mutation.mutate()}
                >
                  {localize('com_obarito_knowledge_submit_correction')}
                </Button>
              </div>
            )}
            {query.data && resource === 'publication' && (
              <div className="border-border-medium space-y-3 rounded-md border p-3">
                <Textarea
                  aria-label={localize('com_obarito_knowledge_reason')}
                  value={reason}
                  onChange={(event) => setReason(event.target.value)}
                />
                <Button
                  type="button"
                  variant="destructive"
                  disabled={!query.data.etag || !reason.trim() || mutation.isLoading}
                  onClick={() => mutation.mutate()}
                >
                  {localize('com_obarito_knowledge_withdraw')}
                </Button>
              </div>
            )}
          </div>
        }
      />
    </OGDialog>
  );
}
