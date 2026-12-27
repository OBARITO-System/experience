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
