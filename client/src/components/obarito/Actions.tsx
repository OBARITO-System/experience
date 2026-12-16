import { useEffect, useState } from 'react';
import Cookies from 'js-cookie';
import { useSetAtom } from 'jotai';
import { useSetRecoilState } from 'recoil';
import { Button, Textarea, clampUiScale, useTheme } from '@librechat/client';
import type { ObaritoResult, ResultAction } from './result';
import useSubmitMessage from '~/hooks/Messages/useSubmitMessage';
import { supportedLocales } from '~/locales/resolve';
import { uiScaleAtom } from '~/store/uiScale';
import { useLocalize } from '~/hooks';
import store from '~/store';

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

function ApplyInterfacePreference({ action }: { action: ResultAction }) {
  const { setTheme } = useTheme();
  const setUiScale = useSetAtom(uiScaleAtom);
  const setLanguage = useSetRecoilState(store.lang);
  const metadata = action.metadata ?? {};
  const theme = metadata.theme;
  const uiScale = metadata.uiScale;
  const scaleDelta = metadata.scaleDelta;
  const locale = metadata.locale;

  useEffect(() => {
    if (theme === 'light' || theme === 'dark' || theme === 'system') setTheme(theme);
    if (typeof uiScale === 'number') setUiScale(clampUiScale(uiScale));
    if (typeof scaleDelta === 'number') {
      setUiScale((current) => clampUiScale(current + scaleDelta));
    }
    if (typeof locale === 'string' && (supportedLocales as readonly string[]).includes(locale)) {
      setLanguage(locale);
      Cookies.set('lang', locale, { expires: 365 });
    }
  }, [locale, scaleDelta, setLanguage, setTheme, setUiScale, theme, uiScale]);

  return null;
}

export default function Actions({ result }: { result: ObaritoResult }) {
  const localize = useLocalize();
  return (
    <>
      {result.actions?.map((action, index) => {
        const key = `${action.capability}-${index}`;
        if (action.capability === 'interface.preference') {
          return <ApplyInterfacePreference key={key} action={action} />;
        }
        if (action.capability === 'knowledge.review') {
          return <ReviewAction key={key} action={action} />;
        }
        return (
          <p key={key} className="text-text-secondary mt-1 text-xs">
            {action.label ?? action.capability} · {action.version}
            {action.pendingApproval ? ` · ${localize('com_obarito_approval_required')}` : ''}
          </p>
        );
      })}
    </>
  );
}
