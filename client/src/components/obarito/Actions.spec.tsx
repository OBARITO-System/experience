/** @jest-environment jsdom */
import { RecoilRoot } from 'recoil';
import { ThemeContext } from '@librechat/client';
import { Provider as JotaiProvider } from 'jotai';
import { fireEvent, render, screen } from '@testing-library/react';
import type { ContextType } from 'react';
import Actions from './Actions';

const mockSubmit = jest.fn();
jest.mock('~/hooks/Messages/useSubmitMessage', () => ({
  __esModule: true,
  default: () => ({ submitMessage: mockSubmit }),
}));
jest.mock('~/hooks', () => ({
  useLocalize: () => (key: string) => key,
}));

describe('OBARITO Search Intelligence actions', () => {
  beforeEach(() => mockSubmit.mockClear());

  it('turns an explicit BFF review action into a persisted composer command', () => {
    render(
      <Actions
        result={{
          schemaVersion: 1,
          kind: 'table',
          id: 'revision-1',
          content: {},
          actions: [
            {
              capability: 'knowledge.review',
              version: '1',
              pendingApproval: true,
              label: 'Review and publish',
              metadata: {
                revisionId: 'revision-1',
                ifMatch: '"1"',
                query: 'find the corrected service',
              },
            },
          ],
          status: 'pending',
        }}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: 'com_obarito_review_correction' }));
    fireEvent.change(screen.getByLabelText('com_obarito_knowledge_note'), {
      target: { value: 'Verified with the caller' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'com_obarito_approve_publish' }));
    expect(mockSubmit).toHaveBeenCalledWith({
      text: expect.stringContaining('/obarito service review '),
    });
    expect(mockSubmit.mock.calls[0][0].text).toContain('"query":"find the corrected service"');
  });

  it('does not invent an action from ordinary Intelligence text', () => {
    const { container } = render(
      <Actions
        result={{
          schemaVersion: 1,
          kind: 'text',
          id: 'result-1',
          content: 'Review this service',
          actions: [],
          status: 'completed',
        }}
      />,
    );
    expect(container.querySelector('button')).toBeNull();
    expect(mockSubmit).not.toHaveBeenCalled();
  });

  it('applies an explicit theme change to the existing interface preference', () => {
    const setTheme = jest.fn();
    const themeContext = {
      theme: 'system',
      setTheme,
      resolvedMode: 'light',
      highContrast: false,
      setThemeRGB: jest.fn(),
      setThemeDefinition: jest.fn(),
      setThemeName: jest.fn(),
      resetTheme: jest.fn(),
    } as ContextType<typeof ThemeContext>;

    render(
      <RecoilRoot>
        <JotaiProvider>
          <ThemeContext.Provider value={themeContext}>
            <Actions
              result={{
                schemaVersion: 1,
                kind: 'text',
                id: 'preference-1',
                content: 'Done',
                actions: [
                  {
                    capability: 'interface.preference',
                    version: 1,
                    pendingApproval: false,
                    metadata: { theme: 'dark' },
                  },
                ],
                status: 'completed',
              }}
            />
          </ThemeContext.Provider>
        </JotaiProvider>
      </RecoilRoot>,
    );
    expect(setTheme).toHaveBeenCalledWith('dark');
  });
});
