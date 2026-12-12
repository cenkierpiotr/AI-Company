import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { TaskListView } from '../src/stepper/TaskList';
import { DocumentListView } from '../src/stepper/DocumentList';

describe('listy zadań i dokumentów', () => {
  it('lista zadań z linkiem i polem Wklej link w zaawansowanych', () => {
    const h = renderToStaticMarkup(<TaskListView items={[{ id: '11111111-1111-4111-8111-111111111111', agent_id: null, type: 'intent.x', state: 'queued', available_at: '' }]} />);
    expect(h).toContain('/tasks/11111111-1111-4111-8111-111111111111/stepper');
    expect(h).toContain('Zaawansowane');
  });
  it('pusta lista dokumentów i przycisk Nowy dokument', () => {
    const h = renderToStaticMarkup(<DocumentListView docs={[]} />);
    expect(h).toContain('Nowy dokument');
    expect(h).toContain('Nie ma jeszcze dokumentów');
  });
});

import { economicsCards } from '../src/metrics/economics';
it('karty ekonomii: liczba i zdanie, bez "mediana"', () => {
  const c = economicsCards({ report: { invoices: 5, costPerInvoiceMinor: null, medianSecondsPerDecision: 30, medianHumanSecondsPerInvoice: null, uneditedRate: 0.5, timeSavedVsBaseline: null }, baseline: { count: 34, meetsMinimum: true, medianSeconds: null, meanSeconds: null } });
  expect(c.find((x) => x.key === 'inv')?.value).toBe('5');
  expect(JSON.stringify(c).toLowerCase()).not.toContain('mediana');
});
