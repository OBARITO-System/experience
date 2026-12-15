/** @jest-environment jsdom */
import { render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import Economy from './Economy';

jest.mock('~/hooks', () => ({
  useLocalize: () => (key: string) => key,
}));

jest.mock('@librechat/client', () => ({
  OGDialog: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
  OGDialogTemplate: ({ title, main }: { title: string; main: React.ReactNode }) => (
    <section aria-label={title}>{main}</section>
  ),
}));

const renderEconomy = () =>
  render(
    <QueryClientProvider client={new QueryClient()}>
      <Economy open onOpenChange={() => undefined} />
    </QueryClientProvider>,
  );

describe('OBARITO Knowledge Economy', () => {
  afterEach(() => delete (global as { fetch?: unknown }).fetch);

  it('shows the contributor summary from Platform', async () => {
    const fetch = jest.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        columns: ['Knowledge Economy', 'Value'],
        rows: [['Eligible uses', '5']],
      }),
    });
    Object.defineProperty(global, 'fetch', { configurable: true, value: fetch });
    renderEconomy();
    expect(await screen.findByText('Eligible uses')).toBeInTheDocument();
    expect(screen.getByText('5')).toBeInTheDocument();
    expect(fetch.mock.calls[0][0]).toBe('/api/platform/economy');
  });

  it('reports unavailability instead of inventing figures', async () => {
    Object.defineProperty(global, 'fetch', {
      configurable: true,
      value: jest.fn().mockResolvedValue({ ok: false, status: 503 }),
    });
    renderEconomy();
    expect(await screen.findByRole('alert')).toHaveTextContent('com_obarito_economy_unavailable');
  });
});
