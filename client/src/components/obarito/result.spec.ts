import { parseResult } from './result';

const marker = (value: unknown) => {
  const encoded = Buffer.from(JSON.stringify(value), 'utf8').toString('base64url');
  return `<!--OBARITO_RESULT:${encoded}-->`;
};

const result = {
  schemaVersion: 1,
  kind: 'text',
  id: 'result-1',
  content: 'Safe text',
  status: 'completed',
};

describe('OBARITO Result transport', () => {
  it('parses the approved inert envelope and keeps ordinary text', () => {
    expect(parseResult(`Before\n${marker(result)}`)).toEqual({
      ok: true,
      prefix: 'Before',
      result,
    });
    expect(parseResult('ordinary model text')).toBeNull();
  });

  it.each(['unknown', 'html', 'script'])('rejects unsupported renderer kind %s', (kind) => {
    expect(parseResult(marker({ ...result, kind }))).toEqual({
      ok: false,
      error: 'malformed',
    });
  });

  it('rejects executable action fields and malformed encodings', () => {
    expect(
      parseResult(
        marker({
          ...result,
          actions: [
            {
              capability: 'booking.confirm',
              version: '1',
              pendingApproval: true,
              script: 'alert(1)',
            },
          ],
        }),
      ),
    ).toEqual({ ok: false, error: 'malformed' });
    expect(parseResult('<!--OBARITO_RESULT:not-json-->')).toEqual({
      ok: false,
      error: 'malformed',
    });
  });

  it('rejects an unknown lifecycle status explicitly', () => {
    expect(parseResult(marker({ ...result, status: 'maybe' }))).toEqual({
      ok: false,
      error: 'malformed',
    });
  });

  it('accepts every approved renderer kind', () => {
    const samples: Record<string, unknown> = {
      text: 'hello',
      list: ['one'],
      table: { columns: ['A'], rows: [['one']] },
      map: { label: 'Home' },
      chart: { data: [1] },
      document: '# Title',
      code: 'const safe = true;',
      form: { fields: [] },
      calendar: { events: [] },
      booking: { options: [] },
      approval: { request: 'Confirm' },
      payment: { options: [] },
    };
    for (const [kind, content] of Object.entries(samples)) {
      expect(parseResult(marker({ ...result, kind, content }))?.ok).toBe(true);
    }
  });

  it('keeps exact source and revision citations only', () => {
    const citations = [{ sourceId: 'source-1', revisionId: 'revision-1' }];
    expect(parseResult(marker({ ...result, citations }))?.ok).toBe(true);
    expect(parseResult(marker({ ...result, citations: [{ sourceId: 'source-1' }] }))).toEqual({
      ok: false,
      error: 'malformed',
    });
  });

  it('accepts only bounded, supported interface preference changes', () => {
    const preference = {
      capability: 'interface.preference',
      version: 1,
      pendingApproval: false,
      metadata: { theme: 'dark', uiScale: 1.2, locale: 'fr' },
    };
    expect(parseResult(marker({ ...result, actions: [preference] }))?.ok).toBe(true);
    expect(
      parseResult(
        marker({
          ...result,
          actions: [{ ...preference, metadata: { theme: 'dark', locale: 'unsupported' } }],
        }),
      ),
    ).toEqual({ ok: false, error: 'malformed' });
  });
});
