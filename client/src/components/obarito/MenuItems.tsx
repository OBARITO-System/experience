import * as Menu from '@ariakit/react/menu';
import { BookOpen, ExternalLink, Flag, MessageSquare, Mic, UserRound } from 'lucide-react';
import type { TStartupConfig } from 'librechat-data-provider';
import { useChatFormContext } from '~/Providers';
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
  const { setValue } = useChatFormContext();
  const product = experience(config);
  if (!product) return null;

  const entries = [
    ['auth-sign-in', 'com_auth_sign_in', UserRound],
    ['auth-sign-up', 'com_auth_sign_up', UserRound],
    ...(product.voiceEnabled ? [['voice', 'com_obarito_voice', Mic] as const] : []),
    ['about', 'com_obarito_about', ExternalLink],
    ['contact', 'com_obarito_contact', MessageSquare],
    ['feedback', 'com_obarito_feedback', MessageSquare],
    ['report', 'com_obarito_report', Flag],
    ['whats-new', 'com_obarito_whats_new', BookOpen],
  ] as const;

  return (
    <>
      <Menu.MenuItem onClick={onAccount} className="select-item text-sm">
        <UserRound className="icon-md" aria-hidden="true" />
        {localize('com_obarito_account')}
      </Menu.MenuItem>
      {entries.map(([topic, key, Icon]) => (
        <Menu.MenuItem
          key={key}
          onClick={() => {
            if (topic === 'voice') {
              openInNewTab(product.links.voice);
              return;
            }
            let command = `/obarito public ${topic}`;
            if (topic === 'auth-sign-in') command = '/obarito auth sign-in';
            if (topic === 'auth-sign-up') command = '/obarito auth sign-up';
            setValue('text', command, { shouldDirty: true, shouldValidate: true });
          }}
          className="select-item text-sm"
        >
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
