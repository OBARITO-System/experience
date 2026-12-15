import { useQuery } from '@tanstack/react-query';
import { OGDialog, OGDialogTemplate } from '@librechat/client';
import type { RefObject } from 'react';
import { useLocalize } from '~/hooks';

type Summary = { columns: string[]; rows: string[][] };

const loadSummary = async (): Promise<Summary> => {
  const response = await fetch('/api/platform/economy', {
    credentials: 'same-origin',
    headers: { accept: 'application/json' },
  });
  if (!response.ok) throw new Error('Knowledge Economy unavailable');
  return response.json();
};

/** The contributor's Knowledge Economy: how contributions are used, allocations and payouts. */
export default function Economy({
  open,
  onOpenChange,
  triggerRef,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  triggerRef?: RefObject<HTMLButtonElement>;
}) {
  const localize = useLocalize();
  const query = useQuery({
    queryKey: ['obarito', 'economy'],
    queryFn: loadSummary,
    enabled: open,
    retry: false,
  });
  let body = <p className="text-text-secondary text-sm">{localize('com_ui_loading')}</p>;
  if (query.isError) {
    body = (
      <p role="alert" className="text-text-secondary text-sm">
        {localize('com_obarito_economy_unavailable')}
      </p>
    );
  } else if (query.data) {
    body = (
      <table className="w-full text-left text-sm">
        <tbody>
          {query.data.rows.map(([label, value]) => (
            <tr key={label} className="border-border-light border-b last:border-0">
              <th scope="row" className="text-text-secondary py-2 pe-4 font-normal">
                {label}
              </th>
              <td className="text-text-primary py-2">{value}</td>
            </tr>
          ))}
        </tbody>
      </table>
    );
  }
  return (
    <OGDialog open={open} onOpenChange={onOpenChange} triggerRef={triggerRef}>
      <OGDialogTemplate
        title={localize('com_obarito_economy')}
        description={localize('com_obarito_economy_description')}
        className="max-w-lg"
        footerClassName="hidden"
        showCancelButton={false}
        main={body}
      />
    </OGDialog>
  );
}
