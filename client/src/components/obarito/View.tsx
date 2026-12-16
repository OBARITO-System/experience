import { Link } from 'react-router-dom';
import type { ObaritoResult } from './result';
import MarkdownLite from '~/components/Chat/Messages/Content/MarkdownLite';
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

function ListItem({ value }: { value: unknown }) {
  if (
    value != null &&
    typeof value === 'object' &&
    'type' in value &&
    value.type === 'conversation' &&
    'conversationId' in value &&
    typeof value.conversationId === 'string' &&
    /^[a-f0-9]{24}$/i.test(value.conversationId) &&
    'title' in value &&
    typeof value.title === 'string'
  ) {
    return (
      <Link
        to={`/c/${value.conversationId}`}
        className="text-accent-primary hover:text-accent-primary-hover underline-offset-4 hover:underline"
      >
        {value.title}
      </Link>
    );
  }
  return <Scalar value={value} />;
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
            <ListItem value={value} />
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
              {citation.attribution && <span className="block">{citation.attribution}</span>}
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
