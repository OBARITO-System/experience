import type { ComponentProps } from 'react';
import ChatForm from '~/components/Chat/Input/ChatForm';
import InferenceStatus from './InferenceStatus';
import usePlaceholder from './usePlaceholder';
import { experience } from './config';
import useStartup from './useStartup';
import Commands from './Commands';
import Voice from './Voice';

type Props = ComponentProps<typeof ChatForm> & {
  voice: boolean;
};

export default function Composer({ voice, placeholder, ...props }: Props) {
  const { data: config } = useStartup();
  const settings = experience(config);
  return (
    <div className="contents">
      <ChatForm {...props} placeholder={usePlaceholder(placeholder, voice)} />
      {settings?.voiceEnabled && (
        <div className="absolute inset-x-0 bottom-full mb-2 flex justify-center">
          <Voice wakeModelUrl={settings.wakeWordUrl} />
        </div>
      )}
      <InferenceStatus />
      {props.isLandingPage && <Commands />}
    </div>
  );
}
