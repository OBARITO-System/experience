import type { TranslationKeys } from '~/hooks';
import { useChatFormContext } from '~/Providers';
import { useLocalize } from '~/hooks';
import { commands } from './Commands';
import useStartup from './useStartup';
import { experience } from './config';

const examples: Array<[TranslationKeys, string | null]> = [
  ['com_obarito_example_remember', null],
  ['com_obarito_example_recall', null],
  ['com_obarito_example_discover', null],
  ['com_obarito_example_multilingual', null],
  ['com_obarito_example_contribute', commands.register],
  ['com_obarito_example_correct', commands.correct],
  ['com_obarito_example_economy', null],
];

/** Landing guidance from the original OBARITO home: examples, then the public links. */
export default function Discovery() {
  const localize = useLocalize();
  const { setValue } = useChatFormContext();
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
    <div className="text-text-secondary mx-auto mt-2 w-full max-w-2xl px-2 text-sm">
      <details className="group">
        <summary className="hover:text-text-primary flex min-h-11 cursor-pointer list-none items-center justify-center gap-2">
          {localize('com_obarito_discover_title')}
          <span aria-hidden="true" className="group-open:hidden">
            +
          </span>
          <span aria-hidden="true" className="hidden group-open:inline">
            -
          </span>
        </summary>
        <p className="mb-2 text-center text-xs">{localize('com_obarito_discover_intro')}</p>
        <ul className="flex flex-wrap justify-center gap-2">
          {examples.map(([key, command]) => (
            <li key={key}>
              <button
                type="button"
                className="border-border-light hover:bg-surface-tertiary rounded-2xl border px-3 py-2 text-start text-xs"
                onClick={() =>
                  setValue('text', command ?? localize(key), {
                    shouldDirty: true,
                    shouldValidate: true,
                  })
                }
              >
                {localize(key)}
              </button>
            </li>
          ))}
        </ul>
      </details>
      <nav
        aria-label={localize('com_obarito_public_links')}
        className="border-border-light mt-4 flex flex-wrap justify-center gap-x-4 gap-y-1 border-t pt-3 text-xs"
      >
        {links.map(([href, key]) => (
          <a
            key={key}
            href={href}
            target="_blank"
            rel="noopener noreferrer"
            className="hover:text-text-primary underline-offset-4 hover:underline"
          >
            {localize(key)}
          </a>
        ))}
      </nav>
    </div>
  );
}
