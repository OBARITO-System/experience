import { useRef, useState } from 'react';
import * as Menu from '@ariakit/react/menu';
import { useLocation, useNavigate } from 'react-router-dom';
import { BookOpen, Coins, LogOut, UserRound } from 'lucide-react';
import { useAuthContext } from '~/hooks/AuthContext';
import { experience, isGuest } from './config';
import { useLocalize } from '~/hooks';
import useStartup from './useStartup';
import Knowledge from './Knowledge';
import Economy from './Economy';
import Account from './Account';

const quiet =
  'text-text-primary hover:bg-surface-hover rounded-xl px-3 py-1.5 text-sm transition-colors';

/** The original OBARITO top line: the brand during a conversation, account actions at the end. */
export default function Bar() {
  const localize = useLocalize();
  const navigate = useNavigate();
  const location = useLocation();
  const { user } = useAuthContext();
  const { data: config } = useStartup();
  const trigger = useRef<HTMLButtonElement>(null);
  const [dialog, setDialog] = useState<'account' | 'knowledge' | 'economy' | null>(null);
  if (!experience(config)) return null;
  const landing = /^\/c\/new\/?$/.test(location.pathname);

  const signOut = async () => {
    await fetch('/api/auth/logout', { method: 'POST', credentials: 'same-origin' }).catch(
      () => undefined,
    );
    window.location.assign('/c/new');
  };

  return (
    <header className="mx-auto flex min-h-12 w-full max-w-3xl items-center justify-between gap-2 px-4 pt-2">
      {landing ? (
        <span />
      ) : (
        <button
          type="button"
          onClick={() => navigate('/c/new')}
          className="text-text-primary flex items-center gap-2 rounded-xl px-1 py-1 text-lg font-medium"
          aria-label={localize('com_obarito_new_conversation')}
        >
          <img src="/obarito/mark.svg" alt="" aria-hidden="true" className="h-6 w-6" />
          OBARITO
        </button>
      )}
      <nav aria-label={localize('com_obarito_account')} className="flex items-center gap-2">
        {isGuest(user) ? (
          <>
            <button type="button" className={quiet} onClick={() => navigate('/login')}>
              {localize('com_obarito_sign_in')}
            </button>
            <button
              type="button"
              className="bg-surface-submit hover:bg-surface-submit-hover rounded-xl px-3 py-1.5 text-sm text-white"
              onClick={() => navigate('/login?mode=create')}
            >
              {localize('com_obarito_create_account')}
            </button>
          </>
        ) : (
          <Menu.MenuProvider>
            <Menu.MenuButton ref={trigger} className={`${quiet} flex items-center gap-2`}>
              <UserRound className="h-4 w-4" aria-hidden="true" />
              {user?.name || localize('com_obarito_account')}
            </Menu.MenuButton>
            <Menu.Menu
              gutter={6}
              className="border-border-light bg-surface-primary z-50 min-w-48 rounded-xl border p-1 shadow-lg"
            >
              <Menu.MenuItem onClick={() => setDialog('account')} className="select-item text-sm">
                <UserRound className="icon-md" aria-hidden="true" />
                {localize('com_obarito_account')}
              </Menu.MenuItem>
              <Menu.MenuItem onClick={() => setDialog('knowledge')} className="select-item text-sm">
                <BookOpen className="icon-md" aria-hidden="true" />
                {localize('com_obarito_knowledge')}
              </Menu.MenuItem>
              <Menu.MenuItem onClick={() => setDialog('economy')} className="select-item text-sm">
                <Coins className="icon-md" aria-hidden="true" />
                {localize('com_obarito_economy')}
              </Menu.MenuItem>
              <Menu.MenuItem onClick={() => void signOut()} className="select-item text-sm">
                <LogOut className="icon-md" aria-hidden="true" />
                {localize('com_obarito_sign_out')}
              </Menu.MenuItem>
            </Menu.Menu>
          </Menu.MenuProvider>
        )}
      </nav>
      {dialog === 'account' && (
        <Account open onOpenChange={() => setDialog(null)} triggerRef={trigger} />
      )}
      {dialog === 'knowledge' && (
        <Knowledge open onOpenChange={() => setDialog(null)} triggerRef={trigger} />
      )}
      {dialog === 'economy' && (
        <Economy open onOpenChange={() => setDialog(null)} triggerRef={trigger} />
      )}
    </header>
  );
}
