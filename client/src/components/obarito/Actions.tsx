import { useState } from 'react';
import { Button, Textarea } from '@librechat/client';
import type { ObaritoResult, ResultAction } from './result';
import useSubmitMessage from '~/hooks/Messages/useSubmitMessage';
import { useLocalize } from '~/hooks';

const text = (value: unknown) =>
  typeof value === 'string' && value.trim().length > 0 ? value : undefined;

function ReviewAction({ action }: { action: ResultAction }) {
  const localize = useLocalize();
  const { submitMessage } = useSubmitMessage();
  const [open, setOpen] = useState(false);
  const [note, setNote] = useState('');
  const [audience, setAudience] = useState('private');
  const metadata = action.metadata ?? {};
  const revisionId = text(metadata.revisionId);
  const ifMatch = text(metadata.ifMatch);
  const query = text(metadata.query);
  if (!revisionId || !ifMatch) return null;

  return (
    <div className="border-border-medium mt-2 rounded-md border p-3">
      <Button type="button" variant="outline" onClick={() => setOpen((value) => !value)}>
        {localize('com_obarito_review_correction')}
      </Button>
      {open && (
        <div className="mt-3 space-y-2">
          <Textarea
            aria-label={localize('com_obarito_knowledge_note')}
            value={note}
            onChange={(event) => setNote(event.target.value)}
          />
          <select
            aria-label={localize('com_obarito_knowledge_audience')}
            className="border-border-medium bg-presentation w-full rounded-md border px-3 py-2 text-sm"
            value={audience}
            onChange={(event) => setAudience(event.target.value)}
          >
            <option value="private">{localize('com_obarito_private')}</option>
            <option value="restricted">{localize('com_obarito_restricted')}</option>
            <option value="public">{localize('com_obarito_public')}</option>
          </select>
          <Button
            type="button"
            variant="submit"
            disabled={!note.trim()}
            onClick={() =>
              submitMessage({
                text: `/obarito service review ${JSON.stringify({
                  revisionId,
                  ifMatch,
                  decision: 'approve',
                  note,
                  audience,
                  ...(query ? { query } : {}),
                })}`,
              })
            }
          >
            {localize('com_obarito_approve_publish')}
          </Button>
        </div>
      )}
    </div>
  );
}

export default function Actions({ result }: { result: ObaritoResult }) {
  const localize = useLocalize();
  return (
    <>
      {result.actions?.map((action, index) =>
        action.capability === 'knowledge.review' ? (
          <ReviewAction key={`${action.capability}-${index}`} action={action} />
        ) : (
          <p key={`${action.capability}-${index}`} className="text-text-secondary mt-1 text-xs">
            {action.label ?? action.capability} · {action.version}
            {action.pendingApproval ? ` · ${localize('com_obarito_approval_required')}` : ''}
          </p>
        ),
      )}
    </>
  );
}
