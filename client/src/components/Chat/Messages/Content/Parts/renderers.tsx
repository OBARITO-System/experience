import { EModelEndpoint } from 'librechat-data-provider';
import type { AgentDisplay, TMessage } from 'librechat-data-provider';
import type {
  MessagePartsImageProps,
  MessagePartsMarkdownProps,
  MessagePartsFilePreviewProps,
} from '~/hooks/Chat/contract';
import MessageIcon from '~/components/Share/MessageIcon';
import ObaritoResult from '~/components/obarito/View';
import FilePreviewDialog from '../FilePreviewDialog';
import { setAppPartRenderers } from './slots';
import MarkdownLite from '../MarkdownLite';
import Markdown from '../Markdown';
import Image from '../Image';

const agentMessage = { endpoint: EModelEndpoint.agents, isCreatedByUser: false } as TMessage;

setAppPartRenderers({
  renderMarkdown: ({
    content,
    variant,
    isLatestMessage,
    codeExecution,
  }: MessagePartsMarkdownProps) => {
    const render = (value: string) =>
      variant === 'lite' ? (
        <MarkdownLite content={value} codeExecution={codeExecution} />
      ) : (
        <Markdown content={value} isLatestMessage={isLatestMessage} />
      );
    return <ObaritoResult content={content} renderMarkdown={render} />;
  },
  renderAgentIcon: (agent: AgentDisplay | undefined) => (
    <MessageIcon message={agentMessage} agent={agent} />
  ),
  renderImage: (props: MessagePartsImageProps) => <Image {...props} />,
  renderFilePreview: (props: MessagePartsFilePreviewProps) => <FilePreviewDialog {...props} />,
});
