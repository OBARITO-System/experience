/** @jest-environment jsdom */
import { MemoryRouter } from 'react-router-dom';
import { render, screen } from '@testing-library/react';
import Result from './View';

jest.mock('./SaveResult', () => ({
  __esModule: true,
  default: () => null,
}));

const mockStartup = {
  appTitle: 'OBARITO',
  experience: {
    name: 'OBARITO',
    voiceEnabled: false,
    links: {},
  },
};

jest.mock('~/data-provider', () => ({
  useGetStartupConfig: () => ({ data: mockStartup }),
}));

jest.mock('~/hooks', () => ({
  useLocalize: () => (key: string, options?: { 0?: number }) =>
    options?.[0] != null ? `${key}:${options[0]}` : key,
}));

jest.mock('~/components/Chat/Messages/Content/MarkdownLite', () => ({
  __esModule: true,
  default: ({ content }: { content: string }) => <div>{content}</div>,
}));

const marker = (value: unknown) =>
  `<!--OBARITO_RESULT:${Buffer.from(JSON.stringify(value), 'utf8').toString('base64url')}-->`;

const base = {
  schemaVersion: 1,
  kind: 'code',
  id: 'result-1',
  content: '<script>alert(1)</script>',
  status: 'completed',
};

describe('OBARITO Result view', () => {
  it('names the typed region and renders code inertly', () => {
    const { container } = render(
      <Result content={marker(base)} renderMarkdown={(content) => <div>{content}</div>} />,
    );
    expect(screen.getByRole('region', { name: 'com_obarito_result' })).toBeVisible();
    expect(container.querySelector('script')).toBeNull();
    expect(container.querySelector('code')).toHaveTextContent('<script>alert(1)</script>');
  });

  it('reports malformed or unsupported results explicitly', () => {
    render(
      <Result
        content={marker({ ...base, kind: 'html' })}
        renderMarkdown={(content) => <div>{content}</div>}
      />,
    );
    expect(screen.getByRole('alert')).toHaveTextContent('com_obarito_result_invalid');
  });

  it('renders private history results as local reopen links', () => {
    const history = {
      ...base,
      kind: 'list',
      content: [
        {
          type: 'conversation',
          conversationId: '65a000000000000000000001',
          title: 'Water quality in Dhaka',
        },
      ],
    };
    render(
      <MemoryRouter>
        <Result content={marker(history)} renderMarkdown={(content) => <div>{content}</div>} />
      </MemoryRouter>,
    );
    expect(screen.getByRole('link', { name: 'Water quality in Dhaka' })).toHaveAttribute(
      'href',
      '/c/65a000000000000000000001',
    );
  });
});
