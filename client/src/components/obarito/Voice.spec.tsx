import { fireEvent, render, screen } from '@testing-library/react';
import Voice from './Voice';

jest.mock('~/hooks', () => ({
  useLocalize: () => (key: string) => key,
}));

jest.mock('@librechat/client', () => ({
  Button: ({ children, ...props }: React.ComponentProps<'button'>) => (
    <button {...props}>{children}</button>
  ),
}));

jest.mock('@livekit/wakeword', () => ({
  WakeWordListener: jest.fn(),
  WakeWordModel: { create: jest.fn() },
}));

jest.mock('livekit-client', () => ({
  createLocalAudioTrack: jest.fn(),
  Room: jest.fn(),
  RoomEvent: { TrackSubscribed: 'track_subscribed', TrackUnsubscribed: 'track_unsubscribed' },
  Track: { Kind: { Audio: 'audio' } },
}));

describe('OBARITO voice control', () => {
  it('reports unsupported browsers without starting capture', () => {
    const getUserMedia = navigator.mediaDevices?.getUserMedia;
    if (navigator.mediaDevices) {
      Object.defineProperty(navigator.mediaDevices, 'getUserMedia', {
        configurable: true,
        value: undefined,
      });
    }
    Object.defineProperty(navigator, 'mediaDevices', {
      configurable: true,
      value: undefined,
    });

    render(<Voice />);
    fireEvent.click(screen.getByRole('button', { name: 'com_obarito_voice_enable' }));
    expect(screen.getByRole('status')).toHaveTextContent('com_obarito_voice_unsupported');

    if (getUserMedia) {
      Object.defineProperty(navigator, 'mediaDevices', {
        configurable: true,
        value: { getUserMedia },
      });
    }
  });
});
