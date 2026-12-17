import { useRef } from 'react';
import { Button } from '@librechat/client';
import { useMutation } from '@tanstack/react-query';
import type { ObaritoResult } from './result';
import { useLocalize } from '~/hooks';

type Output = {
  id: string;
  downloadUrl: string;
};

const value = (result: ObaritoResult) =>
  typeof result.content === 'string' ? result.content : JSON.stringify(result.content, null, 2);

async function save(result: ObaritoResult, key: string): Promise<Output> {
  const response = await fetch('/api/platform/workspace/outputs', {
    method: 'POST',
    credentials: 'same-origin',
    headers: {
      'content-type': 'application/json',
      'idempotency-key': key,
    },
    body: JSON.stringify({
      name: `OBARITO-${result.id.replace(/[^A-Za-z0-9._-]/g, '-').slice(0, 120)}.txt`,
      mediaType: 'text/plain',
      content: value(result),
      provenance: {
        source: 'experience',
        schemaVersion: result.schemaVersion,
        resultId: result.id,
        kind: result.kind,
      },
      expiresInSeconds: 900,
    }),
  });
  if (!response.ok) {
    throw new Error('workspace output unavailable');
  }
  return (await response.json()) as Output;
}

export default function SaveResult({ result }: { result: ObaritoResult }) {
  const localize = useLocalize();
  const key = useRef(crypto.randomUUID());
  const mutation = useMutation(() => save(result, key.current));

  return (
    <div className="mt-3">
      {mutation.data ? (
        <a
          className="text-accent-primary text-sm underline"
          href={mutation.data.downloadUrl}
          rel="noreferrer"
        >
          {localize('com_obarito_download_output')}
        </a>
      ) : (
        <Button
          type="button"
          size="sm"
          variant="outline"
          onClick={() => mutation.mutate()}
          disabled={mutation.isLoading}
          aria-busy={mutation.isLoading}
        >
          {localize('com_obarito_save_output')}
        </Button>
      )}
      {mutation.isError && (
        <p role="alert" className="text-status-error mt-1 text-xs">
          {localize('com_obarito_output_unavailable')}
        </p>
      )}
    </div>
  );
}
