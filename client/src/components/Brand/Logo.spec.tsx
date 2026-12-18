import { render, screen } from '@testing-library/react';
import Logo from './Logo';

const mockStartup = jest.fn();

jest.mock('~/data-provider', () => ({
  useGetStartupConfig: () => ({ data: mockStartup() }),
}));

jest.mock('~/hooks', () => ({
  useLocalize: () => (key: string, values?: { 0?: string }) => values?.[0] ?? key,
}));

jest.mock('~/components/Auth/image', () => ({
  useAuthImage: (src?: string) => ({
    showImage: typeof src === 'string',
    src,
    onError: jest.fn(),
  }),
}));

describe('OBARITO branding logo', () => {
  it('renders safely before startup configuration resolves', () => {
    mockStartup.mockReturnValue(undefined);
    render(<Logo titleFallback />);
    expect(screen.getByRole('img', { name: 'LibreChat' })).toBeTruthy();
  });

  it('renders OBARITO branding after resolved configuration', () => {
    mockStartup.mockReturnValue({
      appTitle: 'OBARITO',
      experience: { name: 'OBARITO', voiceEnabled: true },
      interface: { logo: { url: '/obarito/mark.svg' } },
    });
    render(<Logo titleFallback />);
    expect(screen.getByRole('img', { name: 'OBARITO' })).toBeTruthy();
  });
});
