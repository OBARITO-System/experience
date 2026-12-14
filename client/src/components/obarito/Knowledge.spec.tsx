/** @jest-environment jsdom */
import { fireEvent, render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import Knowledge from './Knowledge';

jest.mock('~/hooks', () => ({
  useLocalize: () => (key: string) => key,
}));

jest.mock('@librechat/client', () => ({
  Button: ({ children, ...props }: React.ButtonHTMLAttributes<HTMLButtonElement>) => (
    <button {...props}>{children}</button>
  ),
  Input: (props: React.InputHTMLAttributes<HTMLInputElement>) => <input {...props} />,
  Textarea: (props: React.TextareaHTMLAttributes<HTMLTextAreaElement>) => <textarea {...props} />,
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

describe('OBARITO Knowledge UI', () => {
  afterEach(() => {
    jest.restoreAllMocks();
    delete (global as { fetch?: unknown }).fetch;
  });

  it('reports a real unavailable Knowledge service without substituting data', async () => {
    Object.defineProperty(global, 'fetch', {
      configurable: true,
      value: jest.fn().mockResolvedValue({ ok: false, status: 503 }),
    });
    render(
      <QueryClientProvider client={new QueryClient()}>
        <Knowledge open onOpenChange={jest.fn()} />
      </QueryClientProvider>,
    );
    fireEvent.change(screen.getByLabelText('com_obarito_knowledge_id'), {
      target: { value: 'entity-1' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'com_obarito_knowledge_load' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('com_obarito_knowledge_unavailable');
  });

  it('renders Platform Search citations from the exact result shape', async () => {
    const fetcher = jest.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        items: [
          {
            id: 'hit-1',
            title: 'Canonical record',
            snippet: 'Verified text',
            citation: { sourceId: 'source-1', revisionId: 'revision-1' },
          },
        ],
        nextCursor: null,
      }),
    });
    Object.defineProperty(global, 'fetch', { configurable: true, value: fetcher });
    render(
      <QueryClientProvider client={new QueryClient()}>
        <Knowledge open onOpenChange={jest.fn()} />
      </QueryClientProvider>,
    );
    fireEvent.change(screen.getByLabelText('com_obarito_knowledge_type'), {
      target: { value: 'search' },
    });
    fireEvent.change(screen.getByLabelText('com_obarito_knowledge_id'), {
      target: { value: 'OBARITO' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'com_obarito_knowledge_load' }));
    expect(await screen.findByText('Canonical record')).toBeVisible();
    expect(screen.getByText(/source-1/)).toHaveTextContent('revision-1');
    expect(fetcher).toHaveBeenCalledWith(
      '/api/platform/search',
      expect.objectContaining({
        body: JSON.stringify({
          query: 'OBARITO',
          scope: 'tenant',
          languages: ['en'],
          limit: 10,
          cursor: null,
          filters: {},
        }),
      }),
    );
  });
});
