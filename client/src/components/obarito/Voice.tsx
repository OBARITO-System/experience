import { useEffect, useRef, useState } from 'react';
import { Button } from '@librechat/client';
import { WakeWordListener, WakeWordModel } from '@livekit/wakeword';
import { createLocalAudioTrack, Room, RoomEvent, Track } from 'livekit-client';
import { useLocalize } from '~/hooks';

type VoiceState = 'off' | 'loading' | 'listening' | 'speaking' | 'error';
type VoiceSession = {
  sessionId: string;
  serverUrl: string;
  token: string;
};
type VoiceEvent = {
  seq: number;
  kind: 'transcript_partial' | 'transcript_final' | 'transcript_corrected';
  turnId: string;
  text: string;
};

type Props = {
  wakeModelUrl?: string;
};

export default function Voice({ wakeModelUrl = '/obarito/obarito.onnx' }: Props) {
  const localize = useLocalize();
  const [state, setState] = useState<VoiceState>('off');
  const [message, setMessage] = useState('');
  const [partial, setPartial] = useState('');
  const [finalText, setFinalText] = useState('');
  const [sessionId, setSessionId] = useState('');
  const roomRef = useRef<Room>();
  const listenerRef = useRef<WakeWordListener>();
  const trackRef = useRef<Awaited<ReturnType<typeof createLocalAudioTrack>>>();
  const sessionRef = useRef<VoiceSession>();
  const seqRef = useRef(0);

  const stop = async () => {
    listenerRef.current?.stop();
    listenerRef.current = undefined;
    trackRef.current?.stop();
    trackRef.current = undefined;
    await roomRef.current?.disconnect();
    roomRef.current = undefined;
    if (sessionRef.current) {
      try {
        await fetch(`/api/obarito/v1/voice/sessions/${sessionRef.current.sessionId}/stop`, {
          method: 'POST',
          credentials: 'same-origin',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({}),
        });
      } catch {
        // Stop is best-effort after the local microphone and room are released.
      }
    }
    sessionRef.current = undefined;
    setSessionId('');
    setState('off');
    setPartial('');
  };

  useEffect(() => {
    return () => {
      void stop();
    };
  }, []);

  useEffect(() => {
    if (!sessionId) return;
    const timer = window.setInterval(async () => {
      try {
        const response = await fetch(`/api/obarito/v1/voice/sessions/${sessionId}/state`, {
          method: 'POST',
          credentials: 'same-origin',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({}),
        });
        if (!response.ok) return;
        const value = (await response.json()) as { events?: VoiceEvent[] };
        const events = value.events ?? [];
        for (const event of events) {
          if (event.seq <= seqRef.current) continue;
          seqRef.current = event.seq;
          if (event.kind === 'transcript_partial') setPartial(event.text);
          if (event.kind === 'transcript_final') {
            setFinalText((current) => `${current}${current ? ' ' : ''}${event.text}`);
            setPartial('');
          }
          if (event.kind === 'transcript_corrected') {
            setFinalText(event.text);
            setPartial('');
          }
        }
      } catch {
        // Keep the current transcript while a transient state request fails.
      }
    }, 500);
    return () => window.clearInterval(timer);
  }, [sessionId]);

  const activate = async () => {
    if (!navigator.mediaDevices?.getUserMedia) {
      setState('error');
      setMessage(localize('com_obarito_voice_unsupported'));
      return;
    }
    setState('loading');
    setMessage(localize('com_obarito_voice_loading'));
    try {
      const modelResponse = await fetch(wakeModelUrl, { method: 'HEAD', cache: 'no-store' });
      if (!modelResponse.ok) {
        setState('error');
        setMessage(localize('com_obarito_voice_model_unavailable'));
        return;
      }
      const model = await WakeWordModel.create([wakeModelUrl], { sampleRate: 16000 });
      const listener = new WakeWordListener(model, { threshold: 0.5, debounce: 2 });
      const track = await createLocalAudioTrack();
      trackRef.current = track;
      listenerRef.current = listener;
      await listener.start({ source: track.mediaStreamTrack });
      setState('listening');
      setMessage(localize('com_obarito_voice_listening'));
      for await (const detection of listener.detections()) {
        setState('loading');
        setMessage(localize('com_obarito_voice_connecting'));
        const response = await fetch('/api/obarito/v1/voice/sessions', {
          method: 'POST',
          credentials: 'same-origin',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            locale: navigator.language || 'en',
            captureConsent: true,
            textFallbackConsent: true,
          }),
        });
        if (!response.ok) throw new Error('Voice session unavailable');
        const session = (await response.json()) as VoiceSession;
        sessionRef.current = session;
        setSessionId(session.sessionId);
        seqRef.current = 0;

        const room = new Room();
        roomRef.current = room;
        room.on(RoomEvent.TrackSubscribed, (track) => {
          if (track.kind === Track.Kind.Audio) {
            track.attach();
            setState('speaking');
          }
        });
        room.on(RoomEvent.TrackUnsubscribed, (track) => {
          if (track.kind === Track.Kind.Audio) setState('listening');
        });
        await room.connect(session.serverUrl, session.token);
        await room.localParticipant.publishTrack(track);
        setState('listening');
        setMessage(localize('com_obarito_voice_listening'));
        void detection;
      }
    } catch (error) {
      const permission = error instanceof DOMException && error.name === 'NotAllowedError';
      setState('error');
      if (permission) {
        setMessage(localize('com_obarito_voice_permission'));
      } else {
        setMessage(localize('com_obarito_voice_failed'));
      }
    }
  };

  let label = localize('com_obarito_voice_retry');
  if (state === 'off') label = localize('com_obarito_voice_enable');
  if (state === 'loading') label = localize('com_obarito_voice_loading');
  if (state === 'listening' || state === 'speaking') {
    label = localize('com_obarito_voice_stop');
  }

  let buttonText = localize('com_obarito_voice_microphone');
  if (state === 'speaking') buttonText = localize('com_obarito_voice_speaking');
  if (state === 'listening') buttonText = localize('com_obarito_voice_listening');

  const onClick = () => {
    if (state === 'off' || state === 'error') {
      void activate();
      return;
    }
    void stop();
  };

  return (
    <div className="flex min-w-0 flex-col items-center gap-1" aria-live="polite">
      <Button
        type="button"
        variant="outline"
        size="icon"
        aria-pressed={state !== 'off'}
        aria-label={label}
        onClick={onClick}
      >
        {buttonText}
      </Button>
      {state !== 'off' && (
        <p className="text-text-secondary max-w-64 text-center text-xs" role="status">
          {message}
        </p>
      )}
      {(partial || finalText) && (
        <p className="max-w-96 text-center text-sm">
          {finalText && <span>{finalText} </span>}
          {partial && <span className="text-text-secondary">{partial}</span>}
        </p>
      )}
    </div>
  );
}
