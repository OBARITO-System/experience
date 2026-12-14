# OBARITO patch provenance

## Preserved upstream

| Area                                                                                       | Upstream owner                                       | Policy                                      | License         |
| ------------------------------------------------------------------------------------------ | ---------------------------------------------------- | ------------------------------------------- | --------------- |
| Conversation rendering, streaming, stop/retry/edit/branch, history, Markdown and artifacts | LibreChat `d4e85d2205c78413ee27d631d7e3b7313556f21d` | Adopt; no replacement implementation        | MIT             |
| Conversation and message storage                                                           | MongoDB 8.0.20 / LibreChat Mongo methods             | Adopt                                       | SSPL-1.0 / MIT  |
| Conversation search projection                                                             | Meilisearch 1.35.1 / LibreChat search                | Adopt                                       | MIT / open core |
| Cookie-session request authentication and tenant isolation                                 | LibreChat authentication/tenant middleware           | Adopt with a Platform `/v1/me` adapter hook | MIT             |

## OBARITO-owned overlay

| Path                             | Owner      | Behavior                                                                                              |
| -------------------------------- | ---------- | ----------------------------------------------------------------------------------------------------- |
| `api/server/obarito/`            | Experience | Strict deployment config, canonical gateway identity, one inference bridge, hidden alternate surfaces |
| `client/src/components/obarito/` | Experience | Brand links, composer copy, typed inert Result renderer                                               |
| `client/public/obarito/`         | Experience | OBARITO graphical mark                                                                                |
| `product/`                       | Experience | Deployment YAML, patch queue, verification and provenance                                             |

## Minimal upstream hooks

Every change outside the paths above is an integration seam; it calls an overlay-owned adapter
instead of carrying product behavior.

| File                                                                                  | Why the hook is unavoidable                                                                                                               |
| ------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------- |
| `api/server/index.js`, `api/server/experimental.js`                                   | Server startup must mount the Experience middleware and inference route before API 404s and alternate routes.                             |
| `api/server/middleware/requireJwtAuth.js`, `api/server/middleware/optionalJwtAuth.js` | Authentication delegates to the validated Platform cookie-session projection and preserves the upstream path when Experience mode is off. |
| `api/server/routes/config.js`                                                         | Startup is the upstream-owned public config boundary; it delegates branding, public links and endpoint assertions to the overlay adapter. |
| `client/src/components/Auth/AuthLayout.tsx`, `client/src/components/Auth/Login.tsx`   | Existing auth screens must replace alternate providers/local forms with Platform-owned links.                                             |
| `client/src/components/Nav/AccountSettings.tsx`                                       | Existing accessible account menu is the deterministic surface for Platform controls.                                                      |
| `client/src/components/Chat/ChatView.tsx`                                             | Existing composer is wrapped without replacing chat, transport or history.                                                                |
| `client/src/components/Chat/Messages/Content/Parts/renderers.tsx`                     | Existing Markdown renderer delegates the exact inert Result marker to the product adapter.                                                |
| `client/src/locales/en/translation.json`                                              | Visible product strings use the existing localization system; only English was added.                                                     |
| `package.json`                                                                        | Adds the required `verify:experience` acceptance command.                                                                                 |

No upstream conversation persistence, stream, message, attachment, artifact, search, or model
implementation is replaced by this patch.

## Consumer revisions

| Consumer     | Exact revision                             | Implemented Experience use                                                                                                     |
| ------------ | ------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------ |
| Platform     | `1d56ff159b629195a705d35bde927934e30005ac` | Cookie `/v1/me`, scopes, short-lived inference grants, Search hits and canonical citation metadata                              |
| Knowledge    | `f5fce91`                                  | Canonical contribution/intake, stable revision reuse, projection, review and withdrawal                                        |
| Intelligence | `2db8afcde825de31932254379ba8086c663876de` | Actual answer/proposal output with exact source/revision citations; no executable actions                                       |
| Contracts    | `2fb3e7333f5c49e39e1a226c8fcefbabe0b90f09` | Schema shapes used by the adapters                                                                                             |
