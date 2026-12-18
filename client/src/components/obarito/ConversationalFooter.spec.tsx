import { fireEvent, render, screen } from '@testing-library/react';
import ConversationalFooter from './ConversationalFooter';

const mockSetValue = jest.fn();

jest.mock('~/Providers', () => ({
  useChatFormContext: () => ({ setValue: mockSetValue }),
}));

jest.mock('~/data-provider', () => ({
  useGetStartupConfig: () => ({
    data: {
      experience: {
        name: 'OBARITO',
        voiceEnabled: true,
        links: {},
      },
    },
  }),
}));

jest.mock('~/hooks', () => ({
  useLocalize: () => (key: string) => key,
}));

describe('OBARITO conversational footer', () => {
  it('turns public footer actions into conversation prompts', () => {
    render(<ConversationalFooter />);
    fireEvent.click(screen.getByRole('button', { name: 'com_obarito_feedback' }));
    expect(mockSetValue).toHaveBeenCalledWith(
      'text',
      '/obarito public feedback',
      expect.objectContaining({ shouldDirty: true }),
    );
  });

  it('includes Whats New', () => {
    render(<ConversationalFooter />);
    expect(screen.getByRole('button', { name: 'com_obarito_whats_new' })).toBeTruthy();
  });
});
