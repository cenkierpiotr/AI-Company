import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { LoginForm } from '../src/components/LoginForm.js';
import { parseApiError } from '../src/api/client.js';

describe('LoginForm', () => {
  const html = renderToStaticMarkup(createElement(LoginForm));
  it('ma etykiety powiązane z polami i polskie teksty', () => {
    expect(html).toContain('Login');
    expect(html).toContain('Hasło');
    expect(html).toContain('Zaloguj się');
    expect(html).toMatch(/<label[^>]*for="login"/);
    expect(html).toMatch(/<input[^>]*id="login"/);
    const lower = html.toLowerCase();
    expect(lower).toContain('autocomplete="username"');
    expect(lower).toContain('autocomplete="current-password"');
    expect(html).toContain('type="password"');
  });
  it('nie zawiera inline style ani zewnętrznych adresów', () => {
    expect(html).not.toContain('style=');
    expect(html).not.toMatch(/https?:\/\//);
  });
});

describe('parseApiError', () => {
  it('mapuje Actionable Error na komunikat i podpowiedź', () => {
    const e = parseApiError({ code: 'UNAUTHENTICATED', message: 'x', retryable: false, fix_hint: 'Zaloguj się.', correlation_id: 'c' }, 401);
    expect(e.code).toBe('UNAUTHENTICATED');
    expect(e.hint).toBe('Zaloguj się.');
  });
  it('nieznany kształt daje bezpieczny błąd ogólny', () => {
    const e = parseApiError('<html>', 502);
    expect(e.code).toBe('INTERNAL');
    expect(e.hint.length).toBeGreaterThan(0);
  });
});
