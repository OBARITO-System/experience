import { useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { GoogleIcon, disabledFillClasses } from '@librechat/client';
import type { TStartupConfig } from 'librechat-data-provider';
import type { FormEvent } from 'react';
import type { TranslationKeys } from '~/hooks';
import PasskeySignIn from '~/components/Auth/PasskeySignIn';
import { useLocalize } from '~/hooks';
import { experience } from './config';

const errors: Record<string, TranslationKeys> = {
  INVALID_CREDENTIALS: 'com_obarito_auth_invalid',
  EMAIL_TAKEN: 'com_obarito_auth_email_taken',
  TOO_MANY_ATTEMPTS: 'com_obarito_auth_rate_limited',
  INVALID_CREDENTIALS_REQUEST: 'com_obarito_auth_check_fields',
};

const field =
  'border-border-light bg-surface-primary text-text-primary focus-visible:ring-text-primary w-full rounded-2xl border px-4 py-3 text-base focus-visible:ring-2 focus-visible:outline-hidden';
const outline =
  'border-border-light bg-surface-primary text-text-primary hover:bg-surface-tertiary focus-visible:ring-text-primary flex w-full items-center justify-center gap-3 rounded-2xl border px-5 py-3 transition-colors focus-visible:ring-2 focus-visible:outline-hidden';

/** OBARITO sign-in: Google, email and password, an optional passkey, or continue as a guest. */
export default function AuthLinks({ config }: { config: TStartupConfig }) {
  const localize = useLocalize();
  const [params] = useSearchParams();
  const [mode, setMode] = useState<'signin' | 'create'>(
    params.get('mode') === 'create' ? 'create' : 'signin',
  );
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<TranslationKeys | null>(null);
  const product = experience(config);
  if (!product) return null;
  const oidc = product.auth?.oidc;
  const create = mode === 'create';

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setBusy(true);
    setError(null);
    const displayName = name.trim();
    try {
      const response = await fetch(`/api/auth/password/${create ? 'register' : 'login'}`, {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(
          create && displayName ? { email, password, displayName } : { email, password },
        ),
      });
      if (response.ok) {
        window.location.assign('/c/new');
        return;
      }
      const body = (await response.json().catch(() => ({}))) as { code?: string };
      setError(errors[body.code ?? ''] ?? 'com_obarito_auth_unavailable');
    } catch {
      setError('com_obarito_auth_unavailable');
    }
    setBusy(false);
  };

  const passwordLabel = localize(
    create ? 'com_obarito_auth_new_password' : 'com_obarito_auth_password',
  );

  return (
    <div className="mt-2 flex flex-col gap-3">
      {oidc && (
        <>
          <a href="/oauth/openid" className={outline} data-testid="obarito-oidc">
            {oidc.provider === 'google' && <GoogleIcon />}
            <span>{oidc.label}</span>
          </a>
          <div className="text-text-secondary flex items-center gap-3 text-xs" aria-hidden="true">
            <span className="bg-border-light h-px flex-1" />
            {localize('com_obarito_or')}
            <span className="bg-border-light h-px flex-1" />
          </div>
        </>
      )}
      <form className="flex flex-col gap-3" onSubmit={submit} aria-busy={busy}>
        {create && (
          <input
            className={field}
            type="text"
            autoComplete="name"
            maxLength={200}
            placeholder={localize('com_obarito_auth_name')}
            aria-label={localize('com_obarito_auth_name')}
            value={name}
            onChange={(event) => setName(event.target.value)}
          />
        )}
        <input
          className={field}
          type="email"
          required
          autoComplete="email"
          maxLength={254}
          placeholder={localize('com_obarito_auth_email')}
          aria-label={localize('com_obarito_auth_email')}
          value={email}
          onChange={(event) => setEmail(event.target.value)}
        />
        <input
          className={field}
          type="password"
          required
          minLength={create ? 10 : 1}
          maxLength={200}
          autoComplete={create ? 'new-password' : 'current-password'}
          placeholder={passwordLabel}
          aria-label={passwordLabel}
          value={password}
          onChange={(event) => setPassword(event.target.value)}
        />
        {error && (
          <p role="alert" className="text-status-error text-sm">
            {localize(error)}
          </p>
        )}
        <button
          type="submit"
          disabled={busy}
          className={`bg-surface-submit hover:bg-surface-submit-hover w-full rounded-2xl px-5 py-3 font-medium text-white transition-colors ${disabledFillClasses}`}
        >
          {localize(create ? 'com_obarito_create_account' : 'com_obarito_sign_in')}
        </button>
      </form>
      <button
        type="button"
        className="text-text-secondary text-sm underline-offset-4 hover:underline"
        onClick={() => {
          setError(null);
          setMode(create ? 'signin' : 'create');
        }}
      >
        {localize(create ? 'com_obarito_auth_have_account' : 'com_obarito_auth_need_account')}
      </button>
      {!create && <PasskeySignIn enabled={config.passkeyLoginEnabled === true} />}
      <a
        href="/c/new"
        className="text-text-secondary mt-1 text-center text-sm underline-offset-4 hover:underline"
      >
        {localize('com_obarito_continue_guest')}
      </a>
    </div>
  );
}
