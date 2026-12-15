import type { ComponentProps } from 'react';
import ChatForm from '~/components/Chat/Input/ChatForm';
import InferenceStatus from './InferenceStatus';
import usePlaceholder from './usePlaceholder';
import Discovery from './Discovery';

type Props = ComponentProps<typeof ChatForm> & {
  voice: boolean;
};

export default function Composer({ voice, placeholder, ...props }: Props) {
  return (
    <div className="contents">
      <ChatForm {...props} placeholder={usePlaceholder(placeholder, voice)} />
      <InferenceStatus />
      {props.isLandingPage && <Discovery />}
    </div>
  );
}
