import type { TStartupConfig } from 'librechat-data-provider';
import PasskeySignIn from '~/components/Auth/PasskeySignIn';
import { experience } from './config';
import { useLocalize } from '~/hooks';

export default function AuthLinks({ config }: { config: TStartupConfig }) {
  const localize = useLocalize();
  const product = experience(config);
  if (!product) return null;

  return (
    <div className="mt-5 flex flex-col gap-2">
      <PasskeySignIn enabled={config.passkeyLoginEnabled === true} preserveConversation />
      {config.registrationEnabled === true && (
        <button
          type="button"
          className="text-text-secondary text-sm underline"
          onClick={() => {
            window.open(product.links.createAccount, 'obarito-create-account', 'popup');
          }}
        >
          {localize('com_auth_sign_up')}
        </button>
      )}
    </div>
  );
}
