const enabled = process.env.OBARITO_REAL_JOURNEY === '1';
if (!enabled) {
  console.log(
    'SKIP real Experience journey: set OBARITO_REAL_JOURNEY=1 with the named runtime variables.',
  );
  process.exit(0);
}

const required = (name) => {
  const value = process.env[name]?.trim();
  if (!value) throw new Error(`Missing ${name}`);
  return value;
};

const experience = new URL(required('OBARITO_EXPERIENCE_URL'));
const intelligence = new URL(required('OBARITO_INTELLIGENCE_URL'));
const cookie = required('OBARITO_SESSION_COOKIE');
const model = required('OBARITO_MODEL_ID');

const get = async (url, options = {}) =>
  fetch(new URL(url, experience), {
    redirect: 'error',
    ...options,
  });

const [experienceHealth, intelligenceHealth] = await Promise.all([
  get('/health'),
  fetch(new URL('/health/ready', intelligence), { redirect: 'error' }),
]);
if (!experienceHealth.ok) throw new Error(`Experience health failed: ${experienceHealth.status}`);
if (!intelligenceHealth.ok) {
  throw new Error(`Intelligence readiness failed: ${intelligenceHealth.status}`);
}

const identity = await get('/api/platform/me', {
  headers: { cookie: `obarito_session=${cookie}` },
});
if (!identity.ok) throw new Error(`Platform session failed: ${identity.status}`);

const inference = await get('/api/obarito/v1/chat/completions', {
  method: 'POST',
  headers: {
    accept: 'text/event-stream',
    'content-type': 'application/json',
    cookie: `obarito_session=${cookie}`,
  },
  body: JSON.stringify({
    model,
    stream: true,
    messages: [{ role: 'user', content: 'Verify the real OBARITO web journey.' }],
  }),
});
if (!inference.ok) {
  throw new Error(
    `Real Experience inference failed: ${inference.status} ${await inference.text()}`,
  );
}
const stream = await inference.text();
const marker = stream.match(/<!--OBARITO_RESULT:([A-Za-z0-9_-]+)-->/);
if (!marker) throw new Error('Real inference returned no typed Result marker');
const result = JSON.parse(Buffer.from(marker[1], 'base64url').toString('utf8'));

const saved = await get('/api/platform/workspace/outputs', {
  method: 'POST',
  headers: {
    'content-type': 'application/json',
    'idempotency-key': crypto.randomUUID(),
    cookie: `obarito_session=${cookie}`,
  },
  body: JSON.stringify({
    name: `OBARITO-${result.id}.txt`,
    mediaType: 'text/plain',
    content: result.content,
    provenance: { source: 'experience-real-journey', resultId: result.id },
    expiresInSeconds: 60,
  }),
});
if (!saved.ok) throw new Error(`Workspace save failed: ${saved.status}`);
const output = await saved.json();
const download = await get(output.downloadUrl, {
  headers: { cookie: `obarito_session=${cookie}` },
});
if (!download.ok || (await download.text()) !== result.content) {
  throw new Error('Workspace output download did not match the real inference result');
}

console.log(
  JSON.stringify({
    experience: experience.origin,
    intelligence: intelligence.origin,
    inferenceResult: result.id,
    workspaceOutput: output.id,
  }),
);
