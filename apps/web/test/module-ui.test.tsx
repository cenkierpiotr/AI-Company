import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { fetchSection } from '../src/module-ui/fetch.js';
import { ModuleScreen } from '../src/module-ui/ModuleScreen.js';
import { cellText, classifyResponse, columnsOf, type ModuleViewState } from '../src/module-ui/model.js';
import { ZGODNOSC_ZARZAD_SPECS } from '../src/module-ui/specs.js';
import { ZGODNOSC_ZARZAD_NAV } from '../src/nav/zgodnosc-zarzad.js';
import { NAV_ITEMS } from '../src/nav.js';

const EXPECTED = ['isms', 'qms', 'itsm', 'bhp-esg', 'policies', 'insurance', 'risk', 'internal-audit', 'controls', 'board', 'strategy', 'investor-relations', 'pr-comms', 'legal', 'authorities', 'group', 'bi'];

describe('classifyResponse', () => {
  it('403 = brak uprawnień, 404 i 409 *_DISABLED = moduł wyłączony', () => {
    expect(classifyResponse(403, null).kind).toBe('forbidden');
    expect(classifyResponse(404, null).kind).toBe('disabled');
    expect(classifyResponse(409, { ok: false, code: 'RISK_DISABLED' }).kind).toBe('disabled');
    expect(classifyResponse(409, { ok: false, code: 'CONFLICT' }).kind).toBe('error');
  });
  it('błędy HTTP i sesji dają komunikat', () => {
    expect(classifyResponse(500, null)).toEqual({ kind: 'error', message: 'Nie udało się pobrać danych (HTTP 500).' });
    expect(classifyResponse(401, null).kind).toBe('error');
  });
  it('pusta lista = empty, lista z danymi = ok', () => {
    expect(classifyResponse(200, { ok: true, items: [] }, 'items').kind).toBe('empty');
    expect(classifyResponse(200, { ok: true, items: [{ a: 1 }] }, 'items')).toEqual({ kind: 'ready', rows: [{ a: 1 }] });
    expect(classifyResponse(200, { ok: true }, 'items').kind).toBe('empty');
  });
  it('bez klucza: obiekt odpowiedzi bez pola ok jest jednym wierszem', () => {
    expect(classifyResponse(200, { ok: true, pending: 2 })).toEqual({ kind: 'ready', rows: [{ pending: 2 }] });
    expect(classifyResponse(200, { ok: true }).kind).toBe('empty');
  });
  it('kolumny i komórki', () => {
    expect(columnsOf([{ a: 1 }, { b: 2, a: 3 }])).toEqual(['a', 'b']);
    expect(cellText(null)).toBe('brak danych');
    expect(cellText({ x: 1 })).toBe('{"x":1}');
  });
});

describe('fetchSection', () => {
  const spec = { id: 's', title: 'S', empty: 'e', path: '/api/v1/x', key: 'items' };
  it('GET z ciasteczkiem i mapowaniem statusu', async () => {
    let seen: { url: string; init: RequestInit } | undefined;
    const st = await fetchSection('http://core', 'a=b', spec, async (url, init) => {
      seen = { url, init };
      return new Response(JSON.stringify({ ok: true, items: [{ id: 1 }] }), { status: 200 });
    });
    expect(st.kind).toBe('ready');
    expect(seen?.url).toBe('http://core/api/v1/x');
    expect(seen?.init.method).toBe('GET');
  });
  it('POST z ciałem oraz błąd sieci', async () => {
    let init: RequestInit | undefined;
    await fetchSection('http://c', '', { ...spec, method: 'POST', body: { withinDays: 90 } }, async (_u, i) => {
      init = i;
      return new Response('{}', { status: 200 });
    });
    expect(init?.body).toBe('{"withinDays":90}');
    const st = await fetchSection('http://c', '', spec, async () => {
      throw new Error('x');
    });
    expect(st).toEqual({ kind: 'error', message: 'Nie udało się połączyć z serwerem.' });
  });
});

describe('specyfikacje modułów W5b', () => {
  it('obejmują wszystkie 17 modułów z ekranami, trasy pod /api/v1, unikalne id', () => {
    expect(ZGODNOSC_ZARZAD_SPECS.map((s) => s.slug).sort()).toEqual([...EXPECTED].sort());
    for (const s of ZGODNOSC_ZARZAD_SPECS) {
      expect(s.title.length).toBeGreaterThan(0);
      const ids = s.sections.map((x) => x.id);
      expect(new Set(ids).size).toBe(ids.length);
      for (const x of s.sections) {
        expect(x.path.startsWith('/api/v1/')).toBe(true);
        expect(x.empty.length).toBeGreaterThan(10);
        expect(`${s.title}${x.title}${x.empty}`).not.toContain('—');
      }
    }
  });
  it('nawigacja ma pozycję dla każdego modułu i trafia do NAV_ITEMS', () => {
    expect(ZGODNOSC_ZARZAD_NAV.map((n) => n.href).sort()).toEqual(EXPECTED.map((e) => `/${e}`).sort());
    for (const n of ZGODNOSC_ZARZAD_NAV) expect(NAV_ITEMS).toContain(n);
  });
});

describe('ModuleScreen', () => {
  const spec = ZGODNOSC_ZARZAD_SPECS.find((s) => s.slug === 'internal-audit')!;
  const render = (states: Record<string, ModuleViewState>): string => renderToStaticMarkup(createElement(ModuleScreen, { spec, states }));
  it('pokazuje etykietę draft, nagłówek i tabelę z podpisami kolumn', () => {
    const html = render({ plan: { kind: 'ready', rows: [{ id: 'a1', status: 'planned' }] } });
    expect(html).toContain('data-testid="mod-draft"');
    expect(html).toContain('<h1');
    expect(html).toContain('scope="col"');
    expect(html).toContain('<caption');
    expect(html).toContain('Zaplanowane');
  });
  it('stany: pusty z opisem, 403, wyłączony, błąd', () => {
    const html = render({ plan: { kind: 'empty' }, findings: { kind: 'forbidden', message: 'x' }, actions: { kind: 'disabled', message: 'x' } });
    expect(html).toContain('Brak zaplanowanych audytów.');
    expect(html).toContain('data-testid="mod-forbidden"');
    expect(html).toContain('data-testid="mod-disabled"');
    expect(render({ plan: { kind: 'error', message: 'Awaria' } })).toContain('role="alert"');
  });
});
