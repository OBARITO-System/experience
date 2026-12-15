import type { TStartupConfig } from 'librechat-data-provider';

export type ExperienceConfig = {
  name: 'OBARITO';
  voiceEnabled: boolean;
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
  auth?: {
    guest: boolean;
    password: boolean;
    passkey: boolean;
    oidc: { label: string; provider: 'google' | 'openid' } | null;
  };
};

export const isGuest = (user?: unknown) =>
  (user as { obaritoKind?: string } | null | undefined)?.obaritoKind === 'guest';

export function experience(config?: TStartupConfig | null): ExperienceConfig | undefined {
  return (config as (TStartupConfig & { experience?: ExperienceConfig }) | undefined)?.experience;
}
