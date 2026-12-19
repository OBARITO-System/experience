import * as DataProvider from '~/data-provider';

const missing = () => ({ data: undefined });

export default function useStartup() {
  const useConfig = DataProvider.useGetStartupConfig ?? missing;
  return useConfig();
}
