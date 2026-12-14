const { isEnabled, createOpenIDUser, getBalanceConfig } = require('@librechat/api');
const { getTenantId } = require('@librechat/data-schemas');
const { createUserIfAbsent, findBalanceByUser, findUser } = require('~/models');
const { getAppConfig } = require('~/server/services/Config');

const field = (value, max = 256) =>
  typeof value === 'string' && value.trim().length > 0 && value.length <= max
    ? value.trim()
    : undefined;

const provision = async ({ payload, openidIssuer }) => {
  if (!isEnabled(process.env.OBARITO_EXPERIENCE_ENABLED)) return undefined;

  const sub = field(payload?.sub);
  const tenantId = field(payload?.tenantId);
  const issuer = field(openidIssuer);
  if (!sub || !tenantId || !issuer || tenantId !== getTenantId()) return undefined;

  const username = field(payload?.preferred_username) ?? `obarito-${sub.slice(-32)}`;
  const name = field(payload?.name) ?? username;
  const result = await createOpenIDUser({
    lookup: {
      findUser,
      openidId: sub,
      openidIssuer: issuer,
      idOnTheSource: field(payload?.oid),
      strategyName: 'obaritoOpenIdProvision',
    },
    profile: {
      openidId: sub,
      openidIssuer: issuer,
      username,
      name,
      emailVerified: false,
      idOnTheSource: field(payload?.oid),
    },
    getAppConfig,
    getBalanceConfig,
    createUserIfAbsent,
    findBalanceByUser,
  });
  return result.user;
};

module.exports = {
  provision,
};
