import * as Menu from '@ariakit/react/menu';
import { BookOpen, ExternalLink, Flag, MessageSquare, Mic, UserRound } from 'lucide-react';
import type { TStartupConfig } from 'librechat-data-provider';
import { openInNewTab } from '~/utils';
import { experience } from './config';
import { useLocalize } from '~/hooks';

export default function ObaritoMenuItems({
  config,
  onAccount,
  onKnowledge,
}: {
  config?: TStartupConfig | null;
  onAccount: () => void;
  onKnowledge: () => void;
}) {
  const localize = useLocalize();
  const product = experience(config);
  if (!product) return null;

  const entries = [
    ...(product.voiceEnabled ? [[product.links.voice, 'com_obarito_voice', Mic] as const] : []),
    [product.links.about, 'com_obarito_about', ExternalLink],
    [product.links.contact, 'com_obarito_contact', MessageSquare],
    [product.links.feedback, 'com_obarito_feedback', MessageSquare],
    [product.links.report, 'com_obarito_report', Flag],
  ] as const;

  return (
    <>
      <Menu.MenuItem onClick={onAccount} className="select-item text-sm">
        <UserRound className="icon-md" aria-hidden="true" />
        {localize('com_obarito_account')}
      </Menu.MenuItem>
      {entries.map(([href, key, Icon]) => (
        <Menu.MenuItem key={key} onClick={() => openInNewTab(href)} className="select-item text-sm">
          <Icon className="icon-md" aria-hidden="true" />
          {localize(key)}
        </Menu.MenuItem>
      ))}
      <Menu.MenuItem onClick={onKnowledge} className="select-item text-sm">
        <BookOpen className="icon-md" aria-hidden="true" />
        {localize('com_obarito_knowledge')}
      </Menu.MenuItem>
    </>
  );
}
