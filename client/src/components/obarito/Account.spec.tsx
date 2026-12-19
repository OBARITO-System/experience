/** @jest-environment jsdom */
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import Account from './Account';

jest.mock('~/hooks', () => ({
  useLocalize: () => (key: string) => key,
}));

jest.mock('@librechat/client', () => ({
  Button: ({ children, ...props }: React.ButtonHTMLAttributes<HTMLButtonElement>) => (
    <button {...props}>{children}</button>
  ),
  OGDialog: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
  OGDialogTemplate: ({
    title,
    description,
    main,
  }: {
    title: string;
    description: string;
    main: React.ReactNode;
  }) => (
    <section aria-label={title}>
      <p>{description}</p>
      {main}
    </section>
  ),
}));

describe('OBARITO account', () => {
  afterEach(() => delete (global as { fetch?: unknown }).fetch);

  it('keeps Platform availability explicit', async () => {
    Object.defineProperty(global, 'fetch', {
      configurable: true,
      value: jest.fn().mockResolvedValue({ ok: false, status: 503 }),
    });
    render(
      <QueryClientProvider client={new QueryClient()}>
        <Account open onOpenChange={jest.fn()} />
      </QueryClientProvider>,
    );
    expect(await screen.findByRole('alert')).toHaveTextContent('com_obarito_account_unavailable');
  });

  it('saves Platform preferences with the loaded ETag', async () => {
    const fetcher = jest
      .fn()
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          id: 'identity-1',
          accountId: 'account-1',
          displayName: 'Person',
        }),
      })
      .mockResolvedValueOnce({
        ok: true,
        headers: { get: (name: string) => (name === 'etag' ? '"4"' : null) },
        json: async () => ({
          identityId: 'identity-1',
          tenantId: 'tenant-1',
          locale: 'en',
          timeZone: 'UTC',
          accessibility: { reducedMotion: false, highContrast: false, captions: false },
          version: 4,
          updatedAt: '2026-01-01T00:00:00Z',
        }),
      })
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          identityId: 'identity-1',
          tenantId: 'tenant-1',
          locale: 'en',
          timeZone: 'UTC',
          accessibility: { reducedMotion: true, highContrast: false, captions: false },
          version: 5,
          updatedAt: '2026-01-01T00:00:01Z',
        }),
      })
      .mockResolvedValue({
        ok: true,
        headers: { get: () => '"5"' },
        json: async () => ({
          identityId: 'identity-1',
          tenantId: 'tenant-1',
          locale: 'en',
          timeZone: 'UTC',
          accessibility: { reducedMotion: true, highContrast: false, captions: false },
          version: 5,
          updatedAt: '2026-01-01T00:00:02Z',
        }),
      });
    Object.defineProperty(global, 'fetch', { configurable: true, value: fetcher });
    render(
      <QueryClientProvider client={new QueryClient()}>
        <Account open onOpenChange={jest.fn()} />
      </QueryClientProvider>,
    );
    const reducedMotion = await screen.findByRole('checkbox', {
      name: 'com_obarito_reducedMotion',
    });
    fireEvent.click(reducedMotion);
    fireEvent.click(screen.getByRole('button', { name: 'com_obarito_save_preferences' }));
    await waitFor(() =>
      expect(fetcher).toHaveBeenCalledWith(
        '/api/platform/preferences',
        expect.objectContaining({
          method: 'PATCH',
          headers: expect.objectContaining({ 'if-match': '"4"' }),
        }),
      ),
    );
  });
});
