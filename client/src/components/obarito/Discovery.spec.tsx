/** @jest-environment jsdom */
import { render, screen } from '@testing-library/react';
import Discovery from './Discovery';

jest.mock('~/hooks', () => ({
  useLocalize: () => (key: string) =>
    ({
      com_obarito_public_links: 'Public links',
      com_obarito_about: 'About OBARITO',
      com_obarito_contact: 'Contact',
      com_obarito_feedback: 'Feedback',
      com_obarito_report: 'Report a problem',
      com_ui_privacy_policy: 'Privacy policy',
      com_ui_terms_of_service: 'Terms of service',
    })[key] ?? key,
}));

jest.mock('./useStartup', () => ({
  __esModule: true,
  default: () => ({
    data: {
      experience: {
        links: {
          about: 'https://briefing.redfortops.com/',
          contact: 'https://redfortops.com/contact',
          feedback: '/obarito/feedback.html',
          report: '/obarito/report.html',
          privacy: '/obarito/privacy.html',
          terms: '/obarito/terms.html',
        },
      },
    },
  }),
}));

describe('OBARITO landing footer', () => {
  it('keeps only six public links, without discovery copy or example prompts', () => {
    render(<Discovery />);

    expect(screen.getByRole('navigation', { name: 'Public links' })).toBeVisible();
    expect(screen.getAllByRole('link')).toHaveLength(6);
    expect(screen.getByRole('link', { name: 'About OBARITO' })).toHaveAttribute(
      'href',
      'https://briefing.redfortops.com/',
    );
    expect(screen.getByRole('link', { name: 'Contact' })).toHaveAttribute(
      'href',
      'https://redfortops.com/contact',
    );
    expect(screen.getByRole('link', { name: 'Feedback' })).toHaveAttribute(
      'href',
      '/obarito/feedback.html',
    );
    expect(screen.getByRole('link', { name: 'Report a problem' })).toHaveAttribute(
      'href',
      '/obarito/report.html',
    );
    expect(screen.getByRole('link', { name: 'Privacy policy' })).toHaveAttribute(
      'href',
      '/obarito/privacy.html',
    );
    expect(screen.getByRole('link', { name: 'Terms of service' })).toHaveAttribute(
      'href',
      '/obarito/terms.html',
    );
    expect(screen.queryByText('Discover what OBARITO can do')).not.toBeInTheDocument();
    expect(screen.queryByRole('button')).not.toBeInTheDocument();
  });
});
