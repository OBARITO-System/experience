import type { ComponentProps } from 'react';
import ChatForm from '~/components/Chat/Input/ChatForm';
import usePlaceholder from './usePlaceholder';

type Props = ComponentProps<typeof ChatForm> & {
  voice: boolean;
};

export default function Composer({ voice, placeholder, ...props }: Props) {
  return <ChatForm {...props} placeholder={usePlaceholder(placeholder, voice)} />;
}
