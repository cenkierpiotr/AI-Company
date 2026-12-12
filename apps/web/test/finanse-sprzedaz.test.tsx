import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { ApiRequestError } from '../src/api/client.js';
import { QueryPanelView, ScreenViewStatic } from '../src/finanse-sprzedaz/ScreenView.js';
import { SCREENS, buildRequest, missingPathFields, screenBySlug } from '../src/finanse-sprzedaz/screens.js';
import { FINANSE_SPRZEDAZ_NAV } from '../src/nav/finanse-sprzedaz.js';
import { NAV_ITEMS } from '../src/nav.js';
import { ModuleTable } from '../src/module-ui/ModuleTable.js';
import { extractRows, stateFromError, stateFromResponse, type ModuleViewState } from '../src/module-ui/model.js';

const q = screenBySlug('finanse/budzet').queries[0]!;
const render = (state: ModuleViewState) => renderToStaticMarkup(createElement(QueryPanelView, { q, state }));
const apiErr = (status: number, body: unknown) => new ApiRequestError({ code: 'X', message: 'Błąd.', hint: 'Spróbuj.', status }, body);

describe('module-ui model', () => {
  it('wyciąga wiersze i rozpoznaje stany', () => {
    expect(extractRows({ ok: true, rows: [{ a: 1 }] })).toEqual([{ a: 1 }]);
    expect(extractRows({ ok: true, x: 1 })).toEqual([{ x: 1 }]);
    expect(stateFromResponse({ ok: true, rows: [] }).kind).toBe('empty');
    expect(stateFromResponse({ enabled: false, runs: [] }).kind).toBe('disabled');
    expect(stateFromResponse({ items: [{ a: 1 }] }).kind).toBe('ready');
  });
  it('403 = brak uprawnień, 404 i 409 *_DISABLED = moduł wyłączony, reszta = błąd', () => {
    expect(stateFromError(apiErr(403, {})).kind).toBe('forbidden');
    expect(stateFromError(apiErr(404, {})).kind).toBe('disabled');
    expect(stateFromError(apiErr(409, { code: 'LEDGER_DISABLED' })).kind).toBe('disabled');
    expect(stateFromError(apiErr(500, {})).kind).toBe('error');
    expect(stateFromError(new Error('x')).kind).toBe('error');
  });
});

describe('ekrany Finanse i Sprzedaż', () => {
  it('pokrywa 11 modułów z unikalnymi ścieżkami i nawigacją', () => {
    expect(SCREENS).toHaveLength(11);
    expect(new Set(SCREENS.map((s) => s.slug)).size).toBe(11);
    expect(FINANSE_SPRZEDAZ_NAV).toHaveLength(11);
    for (const n of FINANSE_SPRZEDAZ_NAV) expect(NAV_ITEMS).toContain(n);
    expect(new Set(NAV_ITEMS.map((i) => i.href)).size).toBe(NAV_ITEMS.length);
  });
  it('buduje żądania: query, path i ciało POST', () => {
    expect(buildRequest(q, { fiscalYear: '2026' })).toEqual({ path: '/api/v1/budgeting/report?fiscalYear=2026' });
    const inv = screenBySlug('sprzedaz/faktury').queries[0]!;
    expect(buildRequest(inv, { id: 'a/b' }).path).toBe('/api/v1/sales-invoicing/invoices/a%2Fb');
    expect(missingPathFields(inv, {})).toEqual(['Identyfikator faktury']);
    const trial = screenBySlug('finanse/ksiega').queries[0]!;
    expect(buildRequest(trial, { period: '2026-12' })).toEqual({ path: '/api/v1/ledger/trial', init: { method: 'POST', body: { period: '2026-12' } } });
  });
  it('renderuje stan pusty z opisem, błąd, moduł wyłączony i brak uprawnień', () => {
    expect(render({ kind: 'empty' })).toContain(q.empty);
    expect(render({ kind: 'error', message: 'Awaria' })).toContain('role="alert"');
    expect(render({ kind: 'disabled', message: 'Wyłączony' })).toContain('data-testid="mod-disabled"');
    expect(render({ kind: 'forbidden', message: 'Brak' })).toContain('data-testid="mod-forbidden"');
  });
  it('tabela ma podpis, nagłówki kolumn i etykietę draft jest widoczna', () => {
    const html = render({ kind: 'ready', rows: [{ konto: '100', saldo: null }] });
    expect(html).toContain('<caption>');
    expect(html).toContain('scope="col"');
    expect(html).toContain('brak danych');
    const shell = renderToStaticMarkup(createElement(ScreenViewStatic, { screen: screenBySlug('sprzedaz/leadgen'), children: null }));
    expect(shell).toContain('data-testid="mod-draft"');
    expect(shell).toContain('data-testid="mod-no-api"');
    expect(renderToStaticMarkup(createElement(ModuleTable, { caption: 'T', rows: [] }))).toContain('<table');
  });
  it('pola formularza mają etykiety', () => {
    expect(render({ kind: 'idle' })).toContain('<label>Rok obrotowy');
  });
});
