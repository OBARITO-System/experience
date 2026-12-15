/** @jest-environment jsdom */
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import type { TStartupConfig } from 'librechat-data-provider';
import AuthLinks from './AuthLinks';

jest.mock('~/hooks', () => ({
  useLocalize: () => (key: string) => key,
}));
// eslint-disable-next-line i18next/no-literal-string
jest.mock('~/components/Auth/PasskeySignIn', () => () => <button type="button">passkey</button>);

const config = {
  passkeyLoginEnabled: true,
  experience: {
    name: 'OBARITO',
    voiceEnabled: false,
    links: {},
    auth: {
      guest: true,
      password: true,
      passkey: true,
      oidc: { label: 'Continue with Google', provider: 'google' },
    },
  },
} as unknown as TStartupConfig;

describe('OBARITO sign-in', () => {
  afterEach(() => delete (global as { fetch?: unknown }).fetch);

  it('offers Google, email and password, an optional passkey and guest access', () => {
    render(
      <MemoryRouter>
        <AuthLinks config={config} />
      </MemoryRouter>,
    );
    expect(screen.getByText('Continue with Google').closest('a')).toHaveAttribute(
      'href',
      '/oauth/openid',
    );
    expect(screen.getByLabelText('com_obarito_auth_email')).toBeInTheDocument();
    expect(screen.getByText('passkey')).toBeInTheDocument();
    expect(screen.getByText('com_obarito_continue_guest')).toHaveAttribute('href', '/c/new');
  });

  it('creates an account through the Platform password route and reports conflicts', async () => {
    const fetch = jest.fn().mockResolvedValue({
      ok: false,
      status: 409,
      json: async () => ({ code: 'EMAIL_TAKEN' }),
    });
    Object.defineProperty(global, 'fetch', { configurable: true, value: fetch });
    render(
      <MemoryRouter initialEntries={['/login?mode=create']}>
        <AuthLinks config={config} />
      </MemoryRouter>,
    );
    fireEvent.change(screen.getByLabelText('com_obarito_auth_email'), {
      target: { value: 'a@b.test' },
    });
    fireEvent.change(screen.getByLabelText('com_obarito_auth_new_password'), {
      target: { value: 'long-enough-password' },
    });
    fireEvent.click(screen.getByText('com_obarito_create_account'));
    await waitFor(() =>
      expect(screen.getByRole('alert')).toHaveTextContent('com_obarito_auth_email_taken'),
    );
    expect(fetch).toHaveBeenCalledWith(
      '/api/auth/password/register',
      expect.objectContaining({
        method: 'POST',
        body: JSON.stringify({ email: 'a@b.test', password: 'long-enough-password' }),
      }),
    );
    expect(screen.queryByText('passkey')).not.toBeInTheDocument();
  });
});
