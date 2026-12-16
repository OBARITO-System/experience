import type { TranslationKeys } from '~/hooks';
import { useLocalize } from '~/hooks';
import useStartup from './useStartup';
import { experience } from './config';

/** Minimal public links beneath the landing composer. */
export default function Discovery() {
  const localize = useLocalize();
  const { data: config } = useStartup();
  const product = experience(config);
  if (!product) return null;
  const links: Array<[string, TranslationKeys]> = [
    [product.links.about, 'com_obarito_about'],
    [product.links.contact, 'com_obarito_contact'],
    [product.links.feedback, 'com_obarito_feedback'],
    [product.links.report, 'com_obarito_report'],
    [product.links.privacy, 'com_ui_privacy_policy'],
    [product.links.terms, 'com_ui_terms_of_service'],
  ];
  return (
    <footer className="text-text-muted mx-auto mt-3 w-full max-w-3xl px-4 pb-3 text-xs">
      <nav
        aria-label={localize('com_obarito_public_links')}
        className="flex flex-wrap items-center justify-center gap-x-4 gap-y-2 text-center"
      >
        {links.map(([href, key]) => (
          <a key={key} href={href} className="underline-offset-4 hover:underline">
            {localize(key)}
          </a>
        ))}
      </nav>
    </footer>
  );
}
