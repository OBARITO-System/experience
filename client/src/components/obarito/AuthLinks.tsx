import type { TStartupConfig } from 'librechat-data-provider';
import PasskeySignIn from '~/components/Auth/PasskeySignIn';
import { experience } from './config';

export default function AuthLinks({ config }: { config: TStartupConfig }) {
  const product = experience(config);
  if (!product) return null;

  return (
    <div className="mt-5 flex flex-col gap-2">
      <PasskeySignIn enabled={config.passkeyLoginEnabled === true} />
    </div>
  );
}
