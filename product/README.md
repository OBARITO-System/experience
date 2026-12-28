# OBARITO Experience overlay

This directory is the deploy-time OBARITO overlay for the preserved LibreChat v0.8.9
conversation application. The upstream patch base is
`d4e85d2205c78413ee27d631d7e3b7313556f21d`; product behavior lives outside upstream chat ownership.

Copy `product/librechat.yaml` into the deployment as `librechat.yaml` and configure:

```text
OBARITO_EXPERIENCE_ENABLED=true
OBARITO_EXPERIENCE_INTERNAL_ORIGIN=http://experience:3080
OBARITO_GATEWAY_ORIGIN=https://gateway.example
OBARITO_PLATFORM_ORIGIN=https://platform.example
OBARITO_KNOWLEDGE_ORIGIN=https://knowledge.example
OBARITO_MODEL_ID=qwen3-4b-instruct-2507-q4km-b12977-v1
OBARITO_MODEL_DIGEST=sha256:a8875f43993f8afd91181c42e8a411e29f2828dd6a415e6d7ec9ccb324425110
OBARITO_VOICE_ENABLED=false
# Required when voice is enabled; LiveKit API and worker credentials remain inside Intelligence.
LIVEKIT_WORKER_SECRET=replace-with-at-least-32-random-characters
LIVEKIT_TOKEN_TTL=5m
OBARITO_MAX_CONTEXT_CHARS=40000
OBARITO_MAX_INPUT_TOKENS=16000
OBARITO_MAX_OUTPUT_TOKENS=4096
OBARITO_MAX_COST_MINOR_UNITS=0
OBARITO_INFERENCE_TIMEOUT_MS=300000
OBARITO_MAX_STREAM_BYTES=2097152
OBARITO_PLATFORM_TIMEOUT_MS=5000
OBARITO_KNOWLEDGE_TIMEOUT_MS=5000
OBARITO_SEARCH_PROJECTION_RETRIES=8
OBARITO_SEARCH_PROJECTION_DELAY_MS=500

DOMAIN_SERVER=https://experience.example
ALLOW_SOCIAL_LOGIN=false
ALLOW_EMAIL_LOGIN=false
ALLOW_REGISTRATION=false
TRUST_TENANT_HEADER=false
```

Experience consumes the `obarito_session` cookie through the Platform `/v1/me` boundary. It never
accepts a client identity header or a bearer JWT. The internal custom-endpoint request carries the
same validated session through the existing request-time credential placeholder; it is revalidated
against Platform on entry. The gateway origin, model identifier, token, and session context are
never included in the browser startup payload. Platform origins and labels are published because
they are public navigation targets.

## Boundaries

- LibreChat owns conversation rendering, streaming, stop/retry/edit/branch, history search,
  attachments, and persistence.
- Experience owns the OBARITO startup projection, bridge route, typed result marker, and visible
  product controls.
- Platform owns canonical identity, tenant access, consent, account, shared workspace, session
  revocation, preferences, and public support pages.
- AI traffic is accepted only through the one custom endpoint in `product/librechat.yaml`.
- Inline image and audio attachments are accepted only as bounded base64 data URLs and forwarded
  as typed attachment parts; remote/private file URLs are rejected at the Experience boundary.

`api/server/obarito` translates LibreChat's internal OpenAI-compatible call to the implemented
`POST /v1/inference/runs` JSON contract and its optional lifecycle SSE, event replay and run recovery
routes. Intelligence HEAD `4b8ae46cc95cc1ee067a27b6fadc6276020d2832` passed 95 JSON, SSE,
voice-contract and streaming tests in addition to syntax and diff checks. Before each call, Experience requires
`inference:answer` in server-derived `/v1/me.scopes`, creates a short-lived Platform grant and
immediately verifies its exact actor, tenant, session and audience. It fails closed on entitlement
absence, grant denial, mismatch or revocation. A completed proposal is rendered as an inert typed
`Result` with exact source and revision citations. Knowledge's implemented read/review routes are
exposed through `/api/obarito/knowledge`; the current production auth boundary returns 503 without
substituting data.

Experience keeps guest sessions distinct from authenticated accounts. Guests may persist and reopen
their own conversations, use public Knowledge Search and enter voice rooms, but cannot access
Workspace, Economy, memory, contributor, task or Knowledge mutation APIs. The compatibility voice
route `POST /api/platform/voice/token` accepts `conversationId` and optionally
`generationCreatedAt`; it requires the same Platform cookie actor and active owned generation as the
existing lifecycle API, returns only `{ "url": "...", "token": "..." }`, and leaves
`/api/obarito/v1/voice/*` unchanged.

Authenticated personal operations are discovered and executed through
`/api/platform/personal/capabilities/actions`, which proxies the exact Platform
`/v1/personal/capabilities/actions` facade. Experience forwards only the Platform session cookie,
an explicit idempotency key and a strictly allowlisted operation/argument envelope; actor,
tenant and credential override fields are rejected.

## Patch queue

1. **Checkpoint 1:** UI/endpoint isolation, typed results, disabled incompatible model/admin/tool
   surfaces, focused security/a11y tests.
2. **Checkpoint 2 (this overlay):** Platform passkey/cookie session, revocation checks, workspace
   outputs/assets/tasks, canonical Knowledge read/review/publication, and entitlement-bound
   Intelligence JSON/SSE/recovery.
3. Voice, Search, Sites, and delegated event delivery after those consumer interfaces are real.
4. Full A02/A05, localization snapshots, real browser a11y, and Lighthouse with deployed services.

## Verification

Run:

```text
npm run verify:experience
```

The command validates this YAML against the product boundary, then runs the focused API and client
security tests, plus an isolated MongoDB fixture that persists and reopens five ordered guest turns,
verifies message identity deduplication and attachments, and rejects reads from another account.
Platform revocation is rechecked on every Experience API request through `/v1/me`.
Intelligence currently remains unprovisioned outside an explicitly supplied real runtime and
renders an explicit unavailable state. Knowledge production authentication is not wired, so the
adapter preserves 503 without substituting data.
Real partner credentials and Platform event delivery are not simulated. The named
`verify:experience:journey` command runs only against an explicit real Platform-cookie environment
and refuses to claim success unless the entitlement grant, inference, and workspace download all
complete.

CI must provide all of:

```text
OBARITO_EXPERIENCE_URL
OBARITO_PLATFORM_URL
OBARITO_INTELLIGENCE_URL
OBARITO_SESSION_COOKIE
OBARITO_MODEL_ID
OBARITO_SERVICE_REGISTRATION_JSON
OBARITO_SERVICE_CORRECTION_JSON
OBARITO_SEARCH_QUERY_JSON
OBARITO_REVIEW_NOTE
OBARITO_REVIEW_AUDIENCE
```

`OBARITO_SESSION_COOKIE` is the raw value of the synthetic `obarito_session` cookie, not a client
identity header. The command fails nonzero when any service, entitlement scope, grant binding,
inference stream, revocation proof, or workspace download is absent; it does not skip.

The registration/correction values are caller-provided. The verifier injects only the returned
entity and revision bindings; it does not include a fixed service, price, phrase, or answer.

## Conversational Search Intelligence commands

The existing composer accepts explicit, JSON-shaped commands:

```text
/obarito service register <CreateKnowledgeService JSON>
/obarito service discover <SearchQuery JSON>
/obarito service correct <CreateKnowledgeCorrection JSON>
```

These are Experience-owned command routes, not model-generated executable actions. Registration
creates a Knowledge entity and source intake; correction reuses the returned entity/version;
review/publish is a separate explicit user action. A completed review with a discovery query
reruns Platform Search and sends its exact source/revision evidence to Intelligence, producing a
new persisted assistant answer with the revised citation.

## Runtime evidence

- 2026-12-14: Intelligence `639ae505c99ebd3482a897cc689eb67c4b761672` was started with the
- 2026-12-28: Intelligence `4b8ae46cc95cc1ee067a27b6fadc6276020d2832` passed 95 isolated tests
  (31 AI-runtime, 9 lifecycle, 17 voice-contract, 38 streaming), plus Python/shell syntax and diff
  checks. Native RTC acceptance remains unclaimed because LiveKit, model and audio fixtures were
  not available; Experience separately verifies room grants, dispatch readiness, cancellation and
  reconnect continuation with isolated fixtures.
- 2026-12-14: the full Experience journey was not claimed. The Platform fixture could not be
  started on this host because its only PostgreSQL instance lacks the required `postgis` and
  `vector` extensions and Docker is unavailable. No entitlement cookie or provider result was
  fabricated; the journey verifier remains gated by named runtime variables and real responses.
