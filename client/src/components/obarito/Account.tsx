import { useState } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import { Button, OGDialog, OGDialogTemplate } from '@librechat/client';
import type { RefObject } from 'react';
import { useLocalize } from '~/hooks';

type Preferences = {
  identityId: string;
  tenantId: string;
  locale: string;
  timeZone: string;
  accessibility: {
    reducedMotion: boolean;
    highContrast: boolean;
    captions: boolean;
  };
  version: number;
  updatedAt: string;
};

type AccountData = {
  me: { id: string; accountId: string; displayName: string; locale: string; status: string };
  preferences: Preferences;
  etag: string;
};

const accessibility = [
  ['reducedMotion', 'com_obarito_reducedMotion'],
  ['highContrast', 'com_obarito_highContrast'],
  ['captions', 'com_obarito_captions'],
] as const;

async function json(response: Response) {
  if (!response.ok) throw new Error('Platform unavailable');
  return response.json();
}

async function load(): Promise<AccountData> {
  const [me, preferenceResponse] = await Promise.all([
    fetch('/api/platform/me', { credentials: 'same-origin' }).then(json),
    fetch('/api/platform/preferences', { credentials: 'same-origin' }),
  ]);
  const preferences = await json(preferenceResponse);
  const etag = preferenceResponse.headers.get('etag');
  if (!etag) throw new Error('Platform preferences version unavailable');
  return { me, preferences, etag };
}

async function update(preferences: Preferences, etag: string): Promise<Preferences> {
  const response = await fetch('/api/platform/preferences', {
    method: 'PATCH',
    credentials: 'same-origin',
    headers: {
      'content-type': 'application/json',
      'if-match': etag,
    },
    body: JSON.stringify({
      locale: preferences.locale,
      timeZone: preferences.timeZone,
      accessibility: preferences.accessibility,
    }),
  });
  return json(response);
}

export default function Account({
  open,
  onOpenChange,
  triggerRef,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  triggerRef?: RefObject<HTMLButtonElement | null>;
}) {
  const localize = useLocalize();
  const query = useQuery({ queryKey: ['obarito', 'account'], queryFn: load, retry: false });
  const [draft, setDraft] = useState<Preferences>();
  const mutation = useMutation({
    mutationFn: () => update(draft ?? query.data!.preferences, query.data!.etag),
    onSuccess: () => query.refetch(),
  });
  const preferences = draft ?? query.data?.preferences;

  return (
    <OGDialog open={open} onOpenChange={onOpenChange} triggerRef={triggerRef}>
      <OGDialogTemplate
        title={localize('com_obarito_account')}
        description={localize('com_obarito_account_description')}
        className="max-w-lg"
        size="roomy"
        footerClassName="hidden"
        showCancelButton={false}
        main={
          <div className="space-y-4">
            {(query.isError || mutation.isError) && (
              <p role="alert" className="text-status-error text-sm">
                {localize('com_obarito_account_unavailable')}
              </p>
            )}
            {query.data && preferences && (
              <>
                <dl className="space-y-1 text-sm">
                  <div>
                    <dt className="text-text-secondary">{localize('com_obarito_name')}</dt>
                    <dd>{query.data.me.displayName}</dd>
                  </div>
                  <div>
                    <dt className="text-text-secondary">{localize('com_obarito_account_id')}</dt>
                    <dd>{query.data.me.accountId}</dd>
                  </div>
                </dl>
                {preferences.accessibility &&
                  accessibility.map(([key, label]) => (
                    <label key={key} className="flex items-center gap-2 text-sm">
                      <input
                        type="checkbox"
                        checked={preferences.accessibility[key]}
                        onChange={(event) =>
                          setDraft({
                            ...preferences,
                            accessibility: {
                              ...preferences.accessibility,
                              [key]: event.target.checked,
                            },
                          })
                        }
                      />
                      {localize(label)}
                    </label>
                  ))}
                <Button
                  type="button"
                  disabled={mutation.isLoading || draft == null}
                  onClick={() => mutation.mutate()}
                >
                  {localize('com_obarito_save_preferences')}
                </Button>
              </>
            )}
          </div>
        }
      />
    </OGDialog>
  );
}
