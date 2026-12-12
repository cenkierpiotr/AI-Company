import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { FeatureSettingsPanel, type FeatureItem } from '../src/components/FeatureSettingsPanel.js';

const alert: FeatureItem = {
  key: 'alert_email',
  title: 'Alerty e-mail (Alertmanager)',
  description: 'Wysyłka alertów.',
  fields: [{ name: 'address', label: 'Adres odbiorcy', required: true, placeholder: 'a@b.pl' }],
  enabled: false,
  config: { address: 'ala@firma.pl' },
  updated_at: null,
};

describe('FeatureSettingsPanel', () => {
  const html = renderToStaticMarkup(createElement(FeatureSettingsPanel, { features: [alert] }));
  it('pokazuje tytuł, opis, wyłączony przełącznik i wartość konfiguracji', () => {
    expect(html).toContain('Alerty e-mail');
    expect(html).toContain('Wysyłka alertów.');
    expect(html).toMatch(/<input[^>]*id="feature-alert_email-enabled"[^>]*type="checkbox"/);
    expect(html).not.toMatch(/id="feature-alert_email-enabled"[^>]*checked/);
    expect(html).toContain('value="ala@firma.pl"');
  });
  it('etykiety powiązane z polami (WCAG)', () => {
    expect(html).toMatch(/<label[^>]*for="feature-alert_email-address"/);
    expect(html).toMatch(/<label[^>]*for="feature-alert_email-enabled"/);
  });
  it('pusta lista pokazuje komunikat', () => {
    expect(renderToStaticMarkup(createElement(FeatureSettingsPanel, { features: [] }))).toContain('Nie udało się wczytać');
  });
});
