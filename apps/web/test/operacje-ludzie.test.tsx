import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { classifyResponse, deriveColumns, type ModuleViewState } from '../src/module-ui/model.js';
import { NAV_OPERACJE_LUDZIE } from '../src/nav/operacje-ludzie.js';
import { NAV_ITEMS } from '../src/nav.js';
import { ModuleScreen } from '../src/operacje-ludzie/ModuleScreen.js';
import { SCREENS, screenBySlug } from '../src/operacje-ludzie/screens.js';

describe('classifyResponse', () => {
  it('mapuje statusy na stany widoku', () => {
    expect(classifyResponse(403, null, 'items').kind).toBe('forbidden');
    expect(classifyResponse(404, null, 'items').kind).toBe('disabled');
    expect(classifyResponse(500, null, 'items').kind).toBe('error');
    expect(classifyResponse(200, { enabled: false, items: [] }, 'items').kind).toBe('disabled');
    expect(classifyResponse(200, { ok: true }, 'items').kind).toBe('empty');
    expect(classifyResponse(200, { items: [] }, 'items').kind).toBe('empty');
    expect(classifyResponse(200, { items: [{ id: 'a' }] }, 'items')).toEqual({ kind: 'ready', rows: [{ id: 'a' }] });
  });
  it('kolumny: id pierwsze, bez długich pól i obiektów, max 6', () => {
    const cols = deriveColumns([{ title: 'T', id: '1', body: 'x', nested: { a: 1 }, a: 1, b: 2, c: 3, d: 4, e: 5 }]);
    expect(cols[0]?.key).toBe('id');
    expect(cols.length).toBe(6);
    expect(cols.some((c) => c.key === 'body' || c.key === 'nested')).toBe(false);
  });
});

describe('rejestr ekranów', () => {
  it('ma 22 unikalne ekrany z trasami i opisami po polsku', () => {
    expect(SCREENS).toHaveLength(22);
    expect(new Set(SCREENS.map((s) => s.path)).size).toBe(22);
    for (const s of SCREENS) expect(s.description.length).toBeGreaterThan(20);
  });
  it('webhooks wymaga admina, a nawigacja jest podpięta w NAV_ITEMS bez duplikatów href', () => {
    expect(screenBySlug('webhooks').minRole).toBe('admin');
    for (const n of NAV_OPERACJE_LUDZIE) expect(NAV_ITEMS.some((i) => i.href === n.href)).toBe(true);
    const hrefs = NAV_ITEMS.map((i) => i.href);
    expect(new Set(hrefs).size).toBe(hrefs.length);
  });
});

describe('ModuleScreen', () => {
  const render = (slug: string, states: ModuleViewState[]) => renderToStaticMarkup(createElement(ModuleScreen, { screen: screenBySlug(slug), states }));
  it('pokazuje etykietę draft i stan pusty z opisem', () => {
    const h = render('support', [{ kind: 'empty' }]);
    expect(h).toContain('Tylko podgląd');
    expect(h).toContain('Brak zgłoszeń klientów.');
  });
  it('403, moduł wyłączony i błąd jako role=alert', () => {
    expect(render('facilities', [{ kind: 'forbidden', message: 'Brak uprawnień' }, { kind: 'disabled', message: 'Moduł wyłączony' }, { kind: 'error', message: 'Błąd X' }])).toMatch(/Brak uprawnień[\s\S]*Moduł wyłączony[\s\S]*Błąd X/);
    expect(render('facilities', [{ kind: 'forbidden', message: 'Brak uprawnień' }, { kind: 'empty' }, { kind: 'empty' }])).toContain('role="alert"');
  });
  it('moduł bez listy w API opisuje to zamiast zmyślać dane', () => {
    expect(render('hr', [{ kind: 'empty' }])).toContain('możesz tu zlecić agentowi');
  });
  it('ai-hr: persony z awatarem AI (inicjały i plakietka), szkice jako tabela', () => {
    const h = render('ai-hr', [
      { kind: 'ready', rows: [{ id: 'persona-0001', name: 'Anna Wiśniewska', jobTitle: 'Analityk', department: 'finance', autonomyLevel: 2, tone: 'formal' }] },
      { kind: 'empty' },
    ]);
    expect(h).toContain('Anna Wiśniewska');
    expect(h).toContain('Anna Wiśniewska<span class="sr-only"> (agent AI)');
    expect(h).toContain('alt=""');
    expect(h).toContain('data-kind="ai"');
    expect(h).toContain('<th scope="col">Persona</th>');
  });
  it('tabela generyczna renderuje wiersze z API z polskimi nagłówkami', () => {
    const h = render('support', [{ kind: 'ready', rows: [{ id: 't1', status: 'open', priority: 'high' }] }]);
    expect(h).toContain('<th scope="col">Priorytet</th>');
    expect(h).toContain('Wysoki');
  });
});
