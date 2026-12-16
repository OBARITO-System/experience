import { useCallback, useEffect, useRef, useState } from 'react';
import { useRecoilValue } from 'recoil';
import { useToastContext } from '@librechat/client';
import type { WakeController, WakeState } from './wake.mjs';
import useSubmitMessage from '~/hooks/Messages/useSubmitMessage';
import { useLocalize } from '~/hooks';
import { wakeWord } from './wake.mjs';
import store from '~/store';

export default function useVoiceActivation(enabled: boolean) {
  const localize = useLocalize();
  const { showToast } = useToastContext();
  const { submitMessage } = useSubmitMessage();
  const language = useRecoilValue(store.lang);
  const [state, setState] = useState<WakeState>('off');
  const controllerRef = useRef<WakeController | null>(null);
  const submitRef = useRef(submitMessage);
  const showToastRef = useRef(showToast);
  const localizeRef = useRef(localize);
  submitRef.current = submitMessage;
  showToastRef.current = showToast;
  localizeRef.current = localize;

  useEffect(() => {
    if (!enabled) return;
    const controller = wakeWord({
      onState: setState,
      onCommand: (command) => {
        controllerRef.current?.stop();
        if (submitRef.current({ text: command }) === false) {
          showToastRef.current({
            message: localizeRef.current('com_obarito_voice_busy'),
            status: 'warning',
          });
        }
      },
    });
    controllerRef.current = controller;
    return () => {
      controller.stop();
      if (controllerRef.current === controller) controllerRef.current = null;
    };
  }, [enabled]);

  const stop = useCallback(() => controllerRef.current?.stop(), []);
  const toggle = useCallback(() => {
    const controller = controllerRef.current;
    if (!controller) return;
    if (controller.enabled) controller.stop();
    else void controller.start(language);
  }, [language]);

  return {
    state,
    active: state === 'listening' || state === 'armed',
    stop,
    toggle,
  };
}
