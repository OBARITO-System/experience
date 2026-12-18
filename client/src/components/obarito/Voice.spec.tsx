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
  it('does not start wake detection when the trained model is unavailable', async () => {
    Object.defineProperty(navigator, 'mediaDevices', {
      configurable: true,
      value: { getUserMedia: jest.fn() },
    });
    global.fetch = jest.fn().mockResolvedValue({ ok: false }) as jest.Mock;
    render(<Voice wakeModelUrl="/missing.onnx" />);
    fireEvent.click(screen.getByRole('button', { name: 'com_obarito_voice_enable' }));
    expect(await screen.findByText('com_obarito_voice_model_unavailable')).toBeTruthy();
  });
  it('reports unsupported browsers without starting capture', () => {
    Object.defineProperty(navigator, 'mediaDevices', {
      configurable: true,
      value: undefined,
    });

    render(<Voice />);
    fireEvent.click(screen.getByRole('button', { name: 'com_obarito_voice_enable' }));
    expect(screen.getByRole('status')).toHaveTextContent('com_obarito_voice_unsupported');
  });
});
