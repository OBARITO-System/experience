import type { TStartupConfig } from 'librechat-data-provider';

export type ExperienceConfig = {
  name: 'OBARITO';
  voiceEnabled: boolean;
  wakeWordUrl?: string;
  links: {
    signIn: string;
    createAccount: string;
    account: string;
    voice: string;
    about: string;
    contact: string;
    feedback: string;
    report: string;
    privacy: string;
    terms: string;
  };
};

export function experience(config?: TStartupConfig | null): ExperienceConfig | undefined {
  return (config as (TStartupConfig & { experience?: ExperienceConfig }) | undefined)?.experience;
}
