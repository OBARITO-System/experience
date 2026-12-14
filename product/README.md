# OBARITO Experience overlay

This directory is the deploy-time OBARITO overlay for the preserved LibreChat v0.8.9
conversation application. The upstream patch base is
`d4e85d2205c78413ee27d631d7e3b7313556f21d`; product behavior lives outside upstream chat ownership.

Copy `product/librechat.yaml` into the deployment as `librechat.yaml` and configure:

```text
OBARITO_EXPERIENCE_ENABLED=true
OBARITO_GATEWAY_ORIGIN=https://gateway.example
OBARITO_PLATFORM_ORIGIN=https://platform.example
OBARITO_MODEL_ID=obarito-primary
OBARITO_VOICE_ENABLED=false
OBARITO_MAX_CONTEXT_CHARS=40000
OBARITO_MAX_OUTPUT_TOKENS=4096
OBARITO_INFERENCE_TIMEOUT_MS=300000
OBARITO_MAX_STREAM_BYTES=2097152

DOMAIN_SERVER=https://experience.example
OPENID_ISSUER=https://identity.example
OPENID_CLIENT_ID=obarito-experience
OPENID_AUDIENCE=obarito-experience
OPENID_CLIENT_SECRET=<secret-or-enable-PKCE>
OPENID_SESSION_SECRET=<secret>
OPENID_REUSE_TOKENS=true
OPENID_USE_PKCE=false
ALLOW_SOCIAL_LOGIN=true
ALLOW_EMAIL_LOGIN=false
ALLOW_REGISTRATION=false
TRUST_TENANT_HEADER=true
```

`OPENID_CLIENT_SECRET` is server-only. If PKCE is used, set `OPENID_USE_PKCE=true`.
The gateway origin, manifest, model identifier, token, and delegated context are never included in
the browser startup payload. Platform origins and labels are published because they are public
navigation targets.

## Boundaries

- LibreChat owns conversation rendering, streaming, stop/retry/edit/branch, history search,
  attachments, and persistence.
- Experience owns the OBARITO startup projection, bridge route, typed result marker, and visible
  product controls.
- Platform owns canonical identity, tenant access, consent, account, shared workspace, session
  revocation, preferences, and public support pages.
- AI traffic is accepted only through the one custom endpoint in `product/librechat.yaml`.

`api/server/obarito` translates the bridge's OpenAI-compatible call to `POST /v1/inference/runs`.
The gateway response is SSE with a monotonic `seq`, `runId`, `kind`, `at`, and `payload`. The bridge
rejects replayed sequences, propagates only inert text or a typed `Result` marker, and never claims
completion without a terminal gateway event.

## Patch queue

1. **Checkpoint 1 (this overlay):** UI/endpoint isolation, canonical OpenID identity, typed results,
   hidden local/model/admin/tool surfaces, focused security/a11y tests.
2. Voice, Knowledge, Search, and Sites contract adapters.
3. Platform event consumers for identity revocation and account deletion, with scoped session and
   history invalidation.
4. Full A02/A05, localization snapshots, stream recovery, real browser a11y, and Lighthouse.

## Verification

Run:

```text
npm run verify:experience
```

The command validates this YAML against the product boundary, then runs the focused API and client
security tests. Real partner credentials, Platform revocation events, and the external provider are
not simulated; those remain deployment acceptance gates.
