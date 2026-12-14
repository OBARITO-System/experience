import { experience } from './config';
import useStartup from './useStartup';
import { useLocalize } from '~/hooks';

export default function usePlaceholder(placeholder?: string, voice = false): string | undefined {
  const localize = useLocalize();
  const { data: config } = useStartup();
  const product = experience(config);
  if (!product) return placeholder;
  return localize(
    product.voiceEnabled && voice ? 'com_obarito_composer_voice' : 'com_obarito_composer',
  );
}
