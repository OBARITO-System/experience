import { useQuery } from '@tanstack/react-query';
import { experience } from './config';
import useStartup from './useStartup';
import { useLocalize } from '~/hooks';

async function status() {
  const response = await fetch('/api/obarito/v1/status', { credentials: 'same-origin' });
  if (!response.ok) throw new Error('Inference unavailable');
  const value = (await response.json()) as { ready?: boolean };
  if (value.ready !== true) throw new Error('Inference unavailable');
  return value;
}

export default function InferenceStatus() {
  const localize = useLocalize();
  const { data: config } = useStartup();
  const query = useQuery({
    queryKey: ['obarito', 'inference', 'status'],
    queryFn: status,
    retry: false,
    enabled: experience(config) != null,
    refetchInterval: 30_000,
  });
  if (!experience(config) || !query.isError) return null;
  return (
    <p role="status" className="text-status-error px-2 text-center text-xs">
      {localize('com_obarito_inference_unavailable')}
    </p>
  );
}
