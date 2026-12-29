import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const yaml = require('js-yaml');
const { getExperienceConfig, validateAppConfig } = require('../api/server/obarito/config.js');

const values = {
  DOMAIN_SERVER: 'https://experience.obarito.test',
  OBARITO_EXPERIENCE_INTERNAL_ORIGIN: 'http://experience:3080',
  OBARITO_PLATFORM_ORIGIN: 'https://platform.obarito.test',
  OBARITO_MODEL_ID: 'obarito-primary',
  OBARITO_KNOWLEDGE_ORIGIN: 'https://knowledge.obarito.test',
};

const source = readFileSync(new URL('../product/librechat.yaml', import.meta.url), 'utf8').replace(
  /\$\{([A-Z0-9_]+)\}/g,
  (match, key) => values[key] ?? match,
);
const product = yaml.load(source);
const config = getExperienceConfig({
  OBARITO_EXPERIENCE_ENABLED: 'true',
  OBARITO_EXPERIENCE_INTERNAL_ORIGIN: values.OBARITO_EXPERIENCE_INTERNAL_ORIGIN,
  OBARITO_COMPOSE_NETWORK: 'true',
  OBARITO_GATEWAY_ORIGIN: 'https://gateway.obarito.test',
  OBARITO_PLATFORM_ORIGIN: values.OBARITO_PLATFORM_ORIGIN,
  OBARITO_KNOWLEDGE_ORIGIN: values.OBARITO_KNOWLEDGE_ORIGIN,
  DOMAIN_SERVER: values.DOMAIN_SERVER,
  OBARITO_MODEL_ID: values.OBARITO_MODEL_ID,
  OBARITO_MODEL_DIGEST: `sha256:${'a'.repeat(64)}`,
  TRUST_TENANT_HEADER: 'false',
  ALLOW_SOCIAL_LOGIN: 'false',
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
      'server/obarito/action.spec.js',
      'server/obarito/inference.spec.js',
      'server/obarito/knowledge.spec.js',
      'server/obarito/platform.spec.js',
      'server/obarito/session.spec.js',
      'server/obarito/search.spec.js',
      'server/obarito/surface.spec.js',
      'server/obarito/operations.spec.js',
      'server/obarito/journey.spec.js',
      'server/obarito/lifecycle.spec.js',
      'server/obarito/voice.spec.js',
    ],
  },
  {
    cwd: fileURLToPath(new URL('../packages/api', import.meta.url)),
    args: [
      jest,
      '--runInBand',
      '--coverage=false',
      'src/obarito.spec.ts',
      'src/voice/gateway.spec.ts',
      'src/voice/service.spec.ts',
      'src/voice/continuation.spec.ts',
      'src/voice/token.spec.ts',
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
      'src/components/obarito/SaveResult.spec.tsx',
      'src/components/obarito/Knowledge.spec.tsx',
      'src/components/obarito/Account.spec.tsx',
      'src/components/obarito/Actions.spec.tsx',
      'src/components/obarito/AuthLinks.spec.tsx',
      'src/components/obarito/Economy.spec.tsx',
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
