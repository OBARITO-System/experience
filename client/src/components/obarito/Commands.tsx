import { Button } from '@librechat/client';
import { useChatFormContext } from '~/Providers';
import { useLocalize } from '~/hooks';

export const commands = {
  register:
    '/obarito service register {"kind":"service","label":"","aliases":[],"language":"en","predicate":"description","value":"","attribution":"","rights":{"retrieve":true,"redistribute":false,"commercialize":false,"train":false,"publicAuthorized":false}}',
  discover: '/obarito service discover {"query":"","languages":["en"],"limit":10,"filters":{}}',
  correct:
    '/obarito service correct {"entityId":"","entityVersion":1,"language":"en","predicate":"description","value":"","attribution":"","query":"","rights":{"retrieve":true,"redistribute":false,"commercialize":false,"train":false,"publicAuthorized":false}}',
} as const;

export default function Commands() {
  const localize = useLocalize();
  const { setValue } = useChatFormContext();
  const set = (value: string) =>
    setValue('text', value, { shouldDirty: true, shouldValidate: true });
  return (
    <div
      className="mt-1 flex flex-wrap justify-center gap-1"
      aria-label={localize('com_obarito_search_commands')}
    >
      <Button type="button" size="sm" variant="ghost" onClick={() => set(commands.register)}>
        {localize('com_obarito_register_service')}
      </Button>
      <Button type="button" size="sm" variant="ghost" onClick={() => set(commands.discover)}>
        {localize('com_obarito_discover_service')}
      </Button>
      <Button type="button" size="sm" variant="ghost" onClick={() => set(commands.correct)}>
        {localize('com_obarito_correct_service')}
      </Button>
    </div>
  );
}
