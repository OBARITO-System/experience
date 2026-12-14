import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const yaml = require('js-yaml');
const { getExperienceConfig, validateAppConfig } = require('../api/server/obarito/config.js');

const values = {
  DOMAIN_SERVER: 'https://experience.obarito.test',
  OBARITO_PLATFORM_ORIGIN: 'https://platform.obarito.test',
  OBARITO_MODEL_ID: 'obarito-primary',
};

const source = readFileSync(new URL('../product/librechat.yaml', import.meta.url), 'utf8').replace(
  /\$\{([A-Z0-9_]+)\}/g,
  (match, key) => values[key] ?? match,
);
const product = yaml.load(source);
const config = getExperienceConfig({
  OBARITO_EXPERIENCE_ENABLED: 'true',
  OBARITO_GATEWAY_ORIGIN: 'https://gateway.obarito.test',
  OBARITO_PLATFORM_ORIGIN: values.OBARITO_PLATFORM_ORIGIN,
  OBARITO_MODEL_ID: values.OBARITO_MODEL_ID,
  OPENID_ISSUER: 'https://identity.obarito.test',
  OPENID_AUDIENCE: 'obarito-experience',
  OPENID_CLIENT_ID: 'obarito-experience',
  OPENID_CLIENT_SECRET: 'verification-only',
  OPENID_SESSION_SECRET: 'verification-only',
  OPENID_REUSE_TOKENS: 'true',
  TRUST_TENANT_HEADER: 'true',
  ALLOW_SOCIAL_LOGIN: 'true',
  ALLOW_EMAIL_LOGIN: 'false',
  ALLOW_REGISTRATION: 'false',
});
validateAppConfig(product, config);

const jest = fileURLToPath(new URL('../node_modules/jest/bin/jest.js', import.meta.url));
const commands = [
  {
    cwd: fileURLToPath(new URL('../api', import.meta.url)),
    args: [
      jest,
      '--runInBand',
      '--coverage=false',
      'server/obarito/config.spec.js',
      'server/obarito/auth.spec.js',
      'server/obarito/identity.spec.js',
      'server/obarito/inference.spec.js',
      'server/obarito/provision.spec.js',
      'server/obarito/surface.spec.js',
    ],
  },
  {
    cwd: fileURLToPath(new URL('../client', import.meta.url)),
    args: [
      jest,
      '--runInBand',
      '--coverage=false',
      'src/components/obarito/result.spec.ts',
      'src/components/obarito/View.spec.tsx',
    ],
  },
];

for (const command of commands) {
  const result = spawnSync(process.execPath, command.args, {
    cwd: command.cwd,
    stdio: 'inherit',
    shell: false,
  });
  if (result.error) throw result.error;
  if (result.status !== 0) process.exit(result.status ?? 1);
}
