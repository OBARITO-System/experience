import { useGetStartupConfig } from '~/data-provider';
import { useChatFormContext } from '~/Providers';
import { useLocalize } from '~/hooks';
import { experience } from './config';

const topics = [
  ['auth-sign-in', 'com_auth_sign_in'],
  ['auth-sign-up', 'com_auth_sign_up'],
  ['about', 'com_obarito_about'],
  ['contact', 'com_obarito_contact'],
  ['feedback', 'com_obarito_feedback'],
  ['report', 'com_obarito_report'],
  ['privacy', 'com_ui_privacy_policy'],
  ['terms', 'com_ui_terms_of_service'],
  ['whats-new', 'com_obarito_whats_new'],
] as const;

export default function ConversationalFooter() {
  const { data: config } = useGetStartupConfig();
  const localize = useLocalize();
  const { setValue } = useChatFormContext();
  const product = experience(config);
  if (!product) return null;

  const prompt = (topic: (typeof topics)[number][0]) => {
    let command = `/obarito public ${topic}`;
    if (topic === 'auth-sign-in') command = '/obarito auth sign-in';
    if (topic === 'auth-sign-up') command = '/obarito auth sign-up';
    setValue('text', command, { shouldDirty: true, shouldValidate: true });
  };

  return (
    <div
      className="text-text-muted absolute right-0 bottom-0 left-0 hidden items-center justify-center gap-2 px-2 py-2 text-center text-xs sm:flex md:px-15"
      aria-label={localize('com_obarito_public_information')}
    >
      {topics.map(([topic, key], index) => (
        <span key={topic} className="flex items-center gap-2">
          {index > 0 && <span className="border-border-medium h-2 border-e" aria-hidden="true" />}
          <button type="button" className="underline" onClick={() => prompt(topic)}>
            {localize(key)}
          </button>
        </span>
      ))}
    </div>
  );
}
