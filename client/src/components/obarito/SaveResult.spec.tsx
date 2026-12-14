/** @jest-environment jsdom */
import { fireEvent, render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import SaveResult from './SaveResult';

jest.mock('~/hooks', () => ({
  useLocalize: () => (key: string) => key,
}));

const result = {
  schemaVersion: 1,
  kind: 'text' as const,
  id: 'result-1',
  content: 'Answer',
  citations: [],
  actions: [],
  status: 'completed',
};

describe('OBARITO workspace output', () => {
  afterEach(() => {
    jest.restoreAllMocks();
    delete (global as { fetch?: unknown }).fetch;
  });

  it('saves through the authenticated Experience BFF and offers its download', async () => {
    const fetcher = jest.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        id: 'output-1',
        downloadUrl: '/api/platform/workspace/outputs/output-1',
      }),
    });
    Object.defineProperty(global, 'fetch', { configurable: true, value: fetcher });
    render(
      <QueryClientProvider client={new QueryClient()}>
        <SaveResult result={result} />
      </QueryClientProvider>,
    );
    fireEvent.click(screen.getByRole('button', { name: 'com_obarito_save_output' }));
    expect(
      await screen.findByRole('link', { name: 'com_obarito_download_output' }),
    ).toHaveAttribute('href', '/api/platform/workspace/outputs/output-1');
    expect(fetcher).toHaveBeenCalledWith(
      '/api/platform/workspace/outputs',
      expect.objectContaining({
        credentials: 'same-origin',
        body: expect.stringContaining('"resultId":"result-1"'),
        headers: expect.objectContaining({ 'idempotency-key': expect.any(String) }),
      }),
    );
  });

  it('keeps an unavailable workspace explicit', async () => {
    Object.defineProperty(global, 'fetch', {
      configurable: true,
      value: jest.fn().mockResolvedValue({ ok: false, status: 503 }),
    });
    render(
      <QueryClientProvider client={new QueryClient()}>
        <SaveResult result={result} />
      </QueryClientProvider>,
    );
    fireEvent.click(screen.getByRole('button', { name: 'com_obarito_save_output' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('com_obarito_output_unavailable');
  });
});
