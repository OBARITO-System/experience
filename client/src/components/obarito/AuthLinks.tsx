import type { TStartupConfig } from 'librechat-data-provider';
import { experience } from './config';
import { useLocalize } from '~/hooks';

export default function AuthLinks({ config }: { config: TStartupConfig }) {
  const localize = useLocalize();
  const product = experience(config);
  if (!product) return null;

  return (
    <div className="mt-5 flex flex-col gap-2">
      <a
        className="bg-accent-primary text-text-inverted hover:bg-accent-primary-hover w-full rounded-md p-3 text-center font-medium"
        href={product.links.signIn}
        rel="noreferrer"
      >
        {localize('com_obarito_sign_in')}
      </a>
      <a
        className="text-accent-primary w-full p-2 text-center text-sm font-medium underline"
        href={product.links.createAccount}
        rel="noreferrer"
      >
        {localize('com_obarito_create_account')}
      </a>
    </div>
  );
}
