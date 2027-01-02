const required = (name) => {
  const value = process.env[name]?.trim();
  if (!value) throw new Error(`CI journey missing required environment variable ${name}`);
  return value;
};

const origin = (name) => {
  const url = new URL(required(name));
  if (url.username || url.password) throw new Error(`${name} must not include credentials`);
  return url;
};

const experience = origin('OBARITO_EXPERIENCE_URL');
const platform = origin('OBARITO_PLATFORM_URL');
const intelligence = origin('OBARITO_INTELLIGENCE_URL');
const cookie = required('OBARITO_SESSION_COOKIE');
const model = required('OBARITO_MODEL_ID');
const registrationInput = JSON.parse(required('OBARITO_SERVICE_REGISTRATION_JSON'));
const correctionInput = JSON.parse(required('OBARITO_SERVICE_CORRECTION_JSON'));
const discoveryInput = JSON.parse(required('OBARITO_SEARCH_QUERY_JSON'));
const reviewNote = required('OBARITO_REVIEW_NOTE');
const reviewAudience = required('OBARITO_REVIEW_AUDIENCE');
const cookieHeader = `obarito_session=${cookie}`;

const request = async (url, options = {}) => {
  let response;
  try {
    response = await fetch(url, { redirect: 'error', ...options });
  } catch (error) {
    throw new Error(`Request unavailable: ${url.origin}${url.pathname} (${error.message})`);
  }
  return response;
};

const expectOk = async (response, label) => {
  if (response.ok) return response;
  const detail = await response.text();
  throw new Error(`${label} failed: HTTP ${response.status}${detail ? ` ${detail}` : ''}`);
};

const resultMarker = async (response, label) => {
  await expectOk(response, label);
  const stream = await response.text();
  const marker = stream.match(/<!--OBARITO_RESULT:([A-Za-z0-9_-]+)-->/);
  if (!marker || !stream.includes('data: [DONE]')) {
    throw new Error(`${label} did not complete with a typed result marker`);
  }
  return JSON.parse(Buffer.from(marker[1], 'base64url').toString('utf8'));
};

const command = async (kind, payload) =>
  resultMarker(
    await request(new URL('/api/obarito/v1/chat/completions', experience), {
      method: 'POST',
      headers: {
        accept: 'text/event-stream',
        'content-type': 'application/json',
        cookie: cookieHeader,
      },
      body: JSON.stringify({
        model,
        stream: true,
        messages: [
          {
            role: 'user',
            content: `/obarito service ${kind} ${JSON.stringify(payload)}`,
          },
        ],
      }),
    }),
    `Experience ${kind}`,
  );

const health = async (base, label) => {
  const response = await request(new URL('/health/ready', base));
  await expectOk(response, `${label} readiness`);
  return response.json();
};

const [, , intelligenceHealth] = await Promise.all([
  expectOk(await request(new URL('/health', experience)), 'Experience health'),
  health(platform, 'Platform'),
  health(intelligence, 'Intelligence'),
]);
if (
  !Array.isArray(intelligenceHealth?.routes) ||
  !intelligenceHealth.routes.some(
    (route) =>
      route?.route === 'generation:answer' &&
      route.manifestId === model &&
      route.health === 'ready',
  )
) {
  throw new Error(`Intelligence is not ready with the expected manifest ${model}`);
}

const identityResponse = await request(new URL('/v1/me', platform), {
  headers: { cookie: cookieHeader },
});
await expectOk(identityResponse, 'Platform identity');
const identity = await identityResponse.json();
if (
  typeof identity?.id !== 'string' ||
  typeof identity?.tenantId !== 'string' ||
  !Array.isArray(identity.scopes) ||
  !identity.scopes.includes('inference:answer')
) {
  throw new Error('Platform cookie is not entitled for inference:answer');
}

const grantResponse = await request(new URL('/v1/inference/grants', platform), {
  method: 'POST',
  headers: {
    'content-type': 'application/json',
    cookie: cookieHeader,
    origin: experience.origin,
  },
  body: JSON.stringify({
    audience: 'experience',
    scope: 'inference:answer',
    expiresInSeconds: 60,
  }),
});
await expectOk(grantResponse, 'Platform inference grant creation');
const grant = await grantResponse.json();
if (
  typeof grant?.id !== 'string' ||
  grant.actorId !== identity.id ||
  grant.tenantId !== identity.tenantId ||
  grant.audience !== 'experience' ||
  grant.scope !== 'inference:answer'
) {
  throw new Error('Platform returned a grant with mismatched identity bindings');
}

const grantUrl = new URL(`/v1/inference/grants/${encodeURIComponent(grant.id)}`, platform);
let journeyError;
let cleanupError;
try {
  const verifyResponse = await request(new URL(`${grantUrl.pathname}/verify`, platform), {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      cookie: cookieHeader,
      origin: experience.origin,
    },
    body: '{}',
  });
  await expectOk(verifyResponse, 'Platform inference grant verification');
  const verification = await verifyResponse.json();
  if (
    verification?.permitted !== true ||
    verification.grantId !== grant.id ||
    verification.actorId !== identity.id ||
    verification.tenantId !== identity.tenantId
  ) {
    throw new Error('Platform grant verification did not permit the exact actor and tenant');
  }

  const registered = await command('register', registrationInput);
  const registerAction = registered.actions?.find(
    (action) => action.capability === 'knowledge.review',
  );
  const registeredRevision = registerAction?.metadata?.revisionId;
  if (!registeredRevision) throw new Error('Registration did not return a review revision action');

  const discovered = await command('review', {
    revisionId: registeredRevision,
    ifMatch: registerAction.metadata.ifMatch,
    decision: 'approve',
    note: reviewNote,
    audience: reviewAudience,
    query: discoveryInput.query,
  });
  if (
    discovered?.schemaVersion !== 1 ||
    discovered.kind !== 'text' ||
    typeof discovered.id !== 'string' ||
    typeof discovered.content !== 'string' ||
    discovered.status !== 'completed' ||
    !Array.isArray(discovered.citations) ||
    discovered.citations.length === 0
  ) {
    throw new Error('Experience returned an invalid typed result');
  }
  if (
    !discovered.citations.every(
      (citation) =>
        citation.entityId &&
        citation.publicationId &&
        citation.observedAt &&
        citation.qualityStatus &&
        Number.isSafeInteger(citation.entityVersion) &&
        citation.entityVersion > 0,
    )
  ) {
    throw new Error('Discovery result is missing canonical typed evidence');
  }

  const revokedResponse = await request(new URL(`${grantUrl.pathname}/verify`, platform), {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      cookie: cookieHeader,
      origin: experience.origin,
    },
    body: '{}',
  });
  if (revokedResponse.status !== 403) {
    throw new Error(
      `Experience did not revoke the prior session grant (expected 403, got ${revokedResponse.status})`,
    );
  }

  const corrected = await command('correct', {
    ...correctionInput,
    entityId: discovered.citations[0].entityId,
    entityVersion: discovered.citations[0].entityVersion,
  });
  const correctionAction = corrected.actions?.find(
    (action) => action.capability === 'knowledge.review',
  );
  if (!correctionAction?.metadata?.revisionId) {
    throw new Error('Correction did not return a review revision action');
  }
  const revised = await command('review', {
    revisionId: correctionAction.metadata.revisionId,
    ifMatch: correctionAction.metadata.ifMatch,
    decision: 'approve',
    note: reviewNote,
    audience: reviewAudience,
    query: discoveryInput.query,
  });
  const revisedCitation = revised.citations?.[0];
  const initialCitation = discovered.citations[0];
  if (!revisedCitation?.revisionId || revisedCitation.revisionId === initialCitation.revisionId) {
    throw new Error('Revised discovery did not cite a new Knowledge revision');
  }
  if (
    !revisedCitation.entityId ||
    !revisedCitation.publicationId ||
    !revisedCitation.qualityStatus
  ) {
    throw new Error('Revised discovery did not preserve typed evidence');
  }

  const saved = await request(new URL('/api/platform/workspace/outputs', experience), {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'idempotency-key': crypto.randomUUID(),
      cookie: cookieHeader,
    },
    body: JSON.stringify({
      name: `OBARITO-${revised.id}.txt`,
      mediaType: 'text/plain',
      content: revised.content,
      provenance: {
        source: 'experience-ci-journey',
        resultId: revised.id,
        grantId: grant.id,
      },
      expiresInSeconds: 60,
    }),
  });
  await expectOk(saved, 'Platform workspace output save');
  const output = await saved.json();
  if (
    typeof output?.id !== 'string' ||
    typeof output.downloadUrl !== 'string' ||
    !output.downloadUrl.startsWith('/')
  ) {
    throw new Error('Platform workspace output response is invalid');
  }

  const download = await request(new URL(output.downloadUrl, experience), {
    headers: { cookie: cookieHeader },
  });
  await expectOk(download, 'Platform workspace output download');
  if ((await download.text()) !== revised.content) {
    throw new Error('Workspace output download did not match the real inference result');
  }

  console.log(
    JSON.stringify({
      ok: true,
      identityId: identity.id,
      tenantId: identity.tenantId,
      grantId: grant.id,
      inferenceResult: revised.id,
      initialRevisionId: initialCitation.revisionId,
      revisedRevisionId: revisedCitation.revisionId,
      workspaceOutput: output.id,
    }),
  );
} catch (error) {
  journeyError = error;
} finally {
  try {
    const revokeResponse = await request(grantUrl, {
      method: 'DELETE',
      headers: { cookie: cookieHeader, origin: experience.origin },
    });
    if (revokeResponse.status !== 204 && revokeResponse.status !== 404) {
      cleanupError = new Error(`Platform grant cleanup failed: HTTP ${revokeResponse.status}`);
    }
  } catch (error) {
    cleanupError = error;
  }
}
if (journeyError) throw journeyError;
if (cleanupError) throw cleanupError;
