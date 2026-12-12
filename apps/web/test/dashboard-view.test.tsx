import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { DashboardView } from '../src/dashboard/DashboardView.js';
import { economicsLines, formatMoney, kpiTiles, type DashboardDto } from '../src/dashboard/model.js';

const empty: DashboardDto = {
  generated_at: '2026-12-06T10:00:00Z',
  kpi: { waiting_count: 0, ai_agents: null, human_employees: null, revenue_minor: null },
  waiting: { items: [], by_zone: { critical: 0, attention: 0, routine: 0 } },
  agents: [],
  economics: null,
  ai_ceo: null,
  morning_report: null,
};

const full: DashboardDto = {
  ...empty,
  kpi: { waiting_count: 2, ai_agents: 1, human_employees: 5, revenue_minor: 123456 },
  waiting: {
    items: [{ id: 'w1', agent_id: 'agent-synt-0001', type: 'intent.email.draft_reply', zone: 'critical', created_at: '2026-12-06T09:00:00Z' }],
    by_zone: { critical: 1, attention: 1, routine: 0 },
  },
  agents: [{ id: 'agent-synt-0001', pending: 1, decided: 3, photo_ref: null }],
  economics: { invoices: 3, costPerInvoiceMinor: 125, medianSecondsPerDecision: 42, uneditedRate: 0.5, timeSavedVsBaseline: null },
  ai_ceo: { title: 'Przesuń moc agenta A', body: 'Treść.', sources: ['KB-1'], assumptions: ['stały wolumen'] },
  morning_report: { date: '2026-12-06', text: 'Raport poranny 2026-12-06' },
};

const html = (d: DashboardDto): string => renderToStaticMarkup(createElement(DashboardView, { data: d }));

describe('Pulpit', () => {
  it('formatuje kwoty i buduje kafelki KPI', () => {
    expect(formatMoney(null)).toBe('brak danych');
    expect(kpiTiles(empty).map((t) => t.label)).toEqual(['Przychód', 'Pracownicy (ludzie)', 'Agenci AI', 'Czeka na Twoją zgodę']);
    expect(kpiTiles(empty).filter((t) => t.empty)).toHaveLength(3);
    expect(economicsLines(full.economics!)[4]?.value).toBe('brak danych');
  });

  it('stan pusty: opisy zamiast danych, działy CMO CRO COO CFO', () => {
    const h = html(empty);
    expect(h).toContain('Skrzynka decyzji jest pusta');
    expect(h).toContain('Brak aktualnej rekomendacji AI CEO');
    expect(h).toContain('Raport poranny nie został jeszcze wygenerowany');
    for (const d of ['CMO', 'CRO', 'COO', 'CFO']) expect(h).toContain(`data-testid="dept-${d}"`);
    expect(h).not.toContain('data-testid="dash-economics"');
  });

  it('dane: avatar agenta AI, rekomendacja, raport, ekonomia, sekcje z nagłówkami', () => {
    const h = html(full);
    expect(h).toContain('data-kind="ai"');
    expect(h).toContain('Przesuń moc agenta A');
    expect(h).toContain('Raport poranny 2026-12-06');
    expect(h).toContain('data-testid="dash-economics"');
    expect(h).toContain('aria-labelledby="dash-waiting"');
    expect(h).toContain('aria-label="Wskaźniki firmy"');
    expect(h).toContain('Krytyczne: 1');
  });
});
