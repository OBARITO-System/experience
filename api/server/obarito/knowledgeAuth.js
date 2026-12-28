const failure = (code) => Object.assign(new Error(code), { code });
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-7][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

const knowledgeHeaders = ({ config, actor, user, contributor = false, reviewer = false }) => {
  const token = config.knowledge.contributorToken;
  if (
    !token ||
    token.length < 32 ||
    !actor ||
    !['password', 'oidc', 'passkey'].includes(actor.kind) ||
    !UUID.test(actor.identityId ?? '') ||
    !UUID.test(actor.tenantId ?? '') ||
    (user?.openidId != null && user.openidId !== actor.identityId) ||
    (user?.tenantId != null && user.tenantId !== actor.tenantId) ||
    (reviewer && !actor.scopes?.includes('knowledge:review'))
  ) {
    throw failure('KNOWLEDGE_ATTRIBUTION_UNAVAILABLE');
  }
  return {
    authorization: `Bearer ${token}`,
    'x-identity-id': actor.identityId,
    'x-tenant-id': actor.tenantId,
    ...(UUID.test(actor.accountId ?? '') ? { 'x-account-id': actor.accountId } : {}),
    'x-obarito-consumer-type': reviewer ? 'platform' : 'experience',
    ...(contributor ? { 'x-obarito-contributor-id': actor.identityId } : {}),
  };
};

module.exports = { knowledgeHeaders };
