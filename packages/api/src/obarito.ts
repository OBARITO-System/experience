/** Limit the web adapter to the configured model and its own chat transport. */
export function obaritoChatRoute(
  method: string,
  path: string,
  body: Record<string, unknown> | undefined,
  model: string | undefined,
): 'submit' | 'transport' | null {
  if (
    method === 'POST' &&
    path === '/agents/chat/OBARITO' &&
    model &&
    body?.endpoint === 'OBARITO' &&
    (body.endpointType == null || body.endpointType === 'custom') &&
    body.model === model &&
    body.agent_id == null &&
    (body.spec == null || body.spec === 'obarito')
  ) {
    return 'submit';
  }
  if (
    (method === 'GET' &&
      /^\/agents\/chat\/(active|(?:stream|status)\/[a-zA-Z0-9_-]+)$/.test(path)) ||
    (method === 'POST' && path === '/agents/chat/abort')
  ) {
    return 'transport';
  }
  return null;
}

export type ObaritoAction = {
  capability: string;
  version: '1';
  pendingApproval: boolean;
  metadata: Record<string, unknown>;
};

const ACTIONS = new Set([
  'interface.preference',
  'knowledge.contribution.prepare',
  'knowledge.contribution.consent',
  'knowledge.contribution.review',
  'knowledge.contribution.withdraw',
  'memory.list',
  'memory.save',
  'memory.forget',
  'memory.revoke',
  'memory.restore',
  'personal.context.get',
  'personal.profile.get',
  'personal.profile.set',
  'assistant.profile.get',
  'assistant.profile.set',
  'task.create',
  'task.find',
  'task.update',
  'document.store',
  'document.retrieve',
  'conversation.find',
  'conversation.output.retrieve',
  'contribution.draft',
  'contribution.consent',
  'contribution.list',
  'contribution.publish',
  'contribution.review',
  'contribution.withdraw',
]);

const READ_ONLY = new Set([
  'memory.list',
  'personal.context.get',
  'personal.profile.get',
  'assistant.profile.get',
  'task.find',
  'document.retrieve',
  'conversation.find',
  'conversation.output.retrieve',
  'contribution.list',
]);
const FORBIDDEN = new Set([
  'actor',
  'actorid',
  'tenant',
  'tenantid',
  'userid',
  'accountid',
  'authorization',
  'cookie',
  'token',
  'secret',
  'apikey',
]);

function safeMetadata(value: unknown): value is Record<string, unknown> {
  if (value == null || typeof value !== 'object' || Array.isArray(value)) return false;
  try {
    const json = JSON.stringify(value);
    if (json.length > 64 * 1024) return false;
    const stack: [string, unknown][] = Object.entries(value);
    while (stack.length > 0) {
      const [key, child] = stack.pop() as [string, unknown];
      if (FORBIDDEN.has(key.toLowerCase())) return false;
      if (child != null && typeof child === 'object') {
        if (Array.isArray(child)) {
          if (child.length > 256) return false;
          stack.push(...child.map((item, index) => [String(index), item] as [string, unknown]));
        } else {
          const entries = Object.entries(child);
          if (entries.length > 128) return false;
          stack.push(...entries);
        }
      }
    }
    return true;
  } catch {
    return false;
  }
}

export function validateObaritoActions(
  value: unknown,
  policy: { account: boolean; scopes: readonly string[] },
): ObaritoAction[] | undefined {
  if (!Array.isArray(value) || value.length > 8) return;
  const result: ObaritoAction[] = [];
  for (const candidate of value) {
    if (candidate == null || typeof candidate !== 'object' || Array.isArray(candidate)) return;
    const action = candidate as Record<string, unknown>;
    const capability = action.capability;
    if (
      typeof capability !== 'string' ||
      !ACTIONS.has(capability) ||
      action.version !== '1' ||
      typeof action.pendingApproval !== 'boolean' ||
      !safeMetadata(action.metadata)
    ) {
      return;
    }
    const mutating = !READ_ONLY.has(capability);
    if (!policy.account || (mutating && action.pendingApproval !== true)) return;
    if (capability.startsWith('knowledge.') && !policy.scopes.includes('knowledge:contribute')) {
      return;
    }
    result.push({
      capability,
      version: '1',
      pendingApproval: action.pendingApproval,
      metadata: action.metadata,
    });
  }
  return result;
}

const PERSONAL_OPERATIONS = new Set([
  'personal.context.get',
  'personal.profile.get',
  'personal.profile.set',
  'assistant.profile.get',
  'assistant.profile.set',
  'memory.list',
  'memory.save',
  'memory.revoke',
  'memory.restore',
  'task.create',
  'task.find',
  'task.update',
  'document.store',
  'document.retrieve',
  'conversation.find',
  'conversation.output.retrieve',
  'contribution.draft',
  'contribution.consent',
  'contribution.list',
  'contribution.publish',
  'contribution.review',
  'contribution.withdraw',
]);

export function validatePersonalAction(value: unknown):
  | {
      operationId: string;
      operation: string;
      arguments: Record<string, unknown>;
    }
  | undefined {
  if (value == null || typeof value !== 'object' || Array.isArray(value)) return;
  const body = value as Record<string, unknown>;
  if (
    typeof body.operationId !== 'string' ||
    body.operationId.length < 1 ||
    body.operationId.length > 128 ||
    typeof body.operation !== 'string' ||
    !PERSONAL_OPERATIONS.has(body.operation) ||
    !safeMetadata(body.arguments)
  ) {
    return;
  }
  return {
    operationId: body.operationId,
    operation: body.operation,
    arguments: body.arguments,
  };
}
