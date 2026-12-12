import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { ApprovalPolicyPanel, modeForCategory, type ApprovalOverview } from '../src/components/ApprovalPolicyPanel.js';

const ov: ApprovalOverview = {
  policies: [{ id: 'p1', scope: 'category', category: 'publication', agent_id: null, mode: 'auto_notify', version: 1, enabled: true }],
  default_mode: 'auto',
  enforcement: true,
  consents: { payment: false, tax_filing: false },
};

describe('ApprovalPolicyPanel', () => {
  const html = renderToStaticMarkup(createElement(ApprovalPolicyPanel, { overview: ov, autoActions: [] }));
  it('pokazuje macierz z polskimi etykietami i presetami', () => {
    expect(html).toContain('Co robią agenci w każdej kategorii');
    expect(html).toContain('Pełna swoboda');
    expect(html).toContain('Zrównoważony');
    expect(html).toContain('Ostrożny');
    expect(html).toContain('Wymaga mojej zgody');
  });
  it('usuwanie danych ma kłódkę i zablokowane tryby auto', () => {
    expect(html).toMatch(/data-category="data_deletion"[\s\S]*?zablokowane/);
    expect(html).toMatch(/id="mode-data_deletion-auto"[^>]*disabled/);
  });
  it('płatności bez potwierdzenia mają zablokowany automat i przycisk odblokowania', () => {
    expect(html).toMatch(/id="mode-payment-auto"[^>]*disabled/);
    expect(html).toContain('Odblokuj automat');
  });
  it('tryb kategorii wynika z polityki albo domyślnego', () => {
    expect(modeForCategory(ov, 'publication')).toBe('auto_notify');
    expect(modeForCategory(ov, 'task_ops')).toBe('auto');
    expect(modeForCategory(ov, 'data_deletion')).toBe('require_approval');
  });
  it('brak danych pokazuje komunikat', () => {
    expect(renderToStaticMarkup(createElement(ApprovalPolicyPanel, { overview: null, autoActions: [] }))).toContain('Nie udało się wczytać');
  });
});
