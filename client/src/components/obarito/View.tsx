import type { ObaritoResult } from './result';
import MarkdownLite from '~/components/Chat/Messages/Content/MarkdownLite';
import PasskeySignIn from '~/components/Auth/PasskeySignIn';
import { parseResult } from './result';
import SaveResult from './SaveResult';
import useStartup from './useStartup';
import { useLocalize } from '~/hooks';
import Actions from './Actions';

type ResultProps = {
  content: string;
  renderMarkdown: (content: string) => React.ReactNode;
};

function Scalar({ value }: { value: unknown }) {
  if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') {
    return <>{String(value)}</>;
  }
  return <pre className="break-words whitespace-pre-wrap">{JSON.stringify(value, null, 2)}</pre>;
}

function Table({ content }: { content: ObaritoResult['content'] }) {
  const table = content as { columns: string[]; rows: unknown[][] };
  return (
    <div className="overflow-x-auto">
      <table className="w-full border-collapse">
        <thead>
          <tr>
            {table.columns.map((column) => (
              <th key={column} scope="col" className="border-border-medium border p-2 text-start">
                {column}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {table.rows.map((row, index) => (
            <tr key={index}>
              {table.columns.map((_column, column) => (
                <td key={column} className="border-border-medium border p-2 align-top">
                  <Scalar value={Array.isArray(row) ? row[column] : undefined} />
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function Content({ result }: { result: ObaritoResult }) {
  const localize = useLocalize();
  if (result.kind === 'auth') {
    const content = result.content as { mode?: 'sign-in' | 'sign-up'; createAccountUrl?: string };
    return (
      <div className="space-y-2">
        {content.mode === 'sign-in' ? (
          <PasskeySignIn enabled={true} preserveConversation />
        ) : (
          <button
            type="button"
            className="border-border-light text-text-primary rounded-md border px-3 py-2 text-sm"
            onClick={() => {
              if (typeof content.createAccountUrl === 'string') {
                window.open(content.createAccountUrl, 'obarito-create-account', 'popup');
              }
            }}
          >
            {localize('com_obarito_continue_registration')}
          </button>
        )}
      </div>
    );
  }
  if (result.kind === 'text' || result.kind === 'document') {
    return <MarkdownLite content={String(result.content)} />;
  }
  if (result.kind === 'code') {
    return (
      <pre className="overflow-x-auto rounded-md p-3 text-sm">
        <code>{String(result.content)}</code>
      </pre>
    );
  }
  if (result.kind === 'list') {
    return (
      <ul className="list-disc space-y-1 ps-5">
        {(result.content as unknown[]).map((value, index) => (
          <li key={index}>
            <Scalar value={value} />
          </li>
        ))}
      </ul>
    );
  }
  if (result.kind === 'table') {
    return <Table content={result.content} />;
  }
  return (
    <pre className="overflow-x-auto rounded-md p-3 text-sm break-words whitespace-pre-wrap">
      {JSON.stringify(result.content, null, 2)}
    </pre>
  );
}

function Result({ result }: { result: ObaritoResult }) {
  const localize = useLocalize();
  return (
    <section
      className="border-border-medium my-3 rounded-md border p-3"
      aria-label={localize('com_obarito_result')}
      data-result-id={result.id}
      data-result-kind={result.kind}
      data-result-status={result.status}
    >
      <Content result={result} />
      {result.citations && (
        <ul className="text-text-secondary mt-2 list-disc space-y-1 ps-5 text-xs">
          {result.citations.map((citation) => (
            <li key={`${citation.sourceId}:${citation.revisionId}`}>
              <span>{citation.label ?? citation.sourceId}</span>
              <span className="block">
                {citation.entityId && `${localize('com_obarito_entity')}: ${citation.entityId} · `}
                {citation.revisionId}
              </span>
              {citation.publicationId && (
                <span className="block">
                  {localize('com_obarito_publication')}: {citation.publicationId}
                </span>
              )}
              {citation.qualityStatus && (
                <span className="block">
                  {localize('com_obarito_quality')}: {citation.qualityStatus}
                  {citation.verificationStatus ? ` · ${citation.verificationStatus}` : ''}
                </span>
              )}
              {citation.observedAt && (
                <span className="block">
                  {localize('com_obarito_observed')}: {citation.observedAt}
                </span>
              )}
            </li>
          ))}
        </ul>
      )}
      <Actions result={result} />
      <SaveResult result={result} />
    </section>
  );
}

export default function ObaritoResultView({ content, renderMarkdown }: ResultProps) {
  const { data: config } = useStartup();
  const localize = useLocalize();
  const parsed = parseResult(content);
  const experience = (config as (typeof config & { experience?: unknown }) | undefined)?.experience;
  if (!experience || !parsed) {
    return <>{renderMarkdown(content)}</>;
  }
  if (!parsed.ok) {
    return (
      <p role="alert" className="text-status-error">
        {localize('com_obarito_result_invalid')}
      </p>
    );
  }
  return (
    <>
      {parsed.prefix && renderMarkdown(parsed.prefix)}
      <Result result={parsed.result} />
    </>
  );
}
