import { createElement } from 'react';
import { renderToString } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { EvidenceView } from '../src/features/evidence/EvidenceView.js';
import {
  buildFieldEdit,
  evidenceMode,
  evidenceWarnings,
  fieldsMissingSource,
  markEdited,
  sha256Hex,
  type EvidenceDocument,
} from '../src/features/evidence/model.js';

const pdf = (over: Partial<Extract<EvidenceDocument, { kind: 'pdf' }>> = {}): EvidenceDocument => ({
  kind: 'pdf',
  blobRef: 'blob:inv-1',
  hiddenTextLayerMismatch: false,
  fields: [
    { key: 'gross', label: 'Brutto', value: '123,00', confidence: 0.97, source: { kind: 'bbox', page: 1, bbox: { x: 0.1, y: 0.2, w: 0.2, h: 0.05 } } },
    { key: 'iban', label: 'Rachunek', value: '61109010140000071219812874', confidence: 0.6, source: { kind: 'bbox', page: 1, bbox: { x: 0.1, y: 0.4, w: 0.4, h: 0.05 } }, piiRef: 'pii:iban-1' },
  ],
  ...over,
});

const xml: EvidenceDocument = {
  kind: 'ksef_xml',
  fields: [{ key: 'gross', label: 'Brutto', value: '123,00', confidence: null, source: { kind: 'xml_node', path: '/Faktura/Fa/P_15' } }],
};

describe('evidence model', () => {
  it('kazde pole ma wskazanie zrodla', () => {
    expect(fieldsMissingSource(pdf())).toEqual([]);
    expect(fieldsMissingSource(xml)).toEqual([]);
    const bad = pdf();
    bad.fields[0] = { ...bad.fields[0]!, source: null };
    expect(fieldsMissingSource(bad)).toEqual(['gross']);
    expect(evidenceWarnings(bad).some((w) => w.code === 'missing_source')).toBe(true);
  });

  it('tryb XML-node dla KSeF, obraz dla PDF', () => {
    expect(evidenceMode(xml)).toBe('xml_node');
    expect(evidenceMode(pdf())).toBe('image');
  });

  it('ostrzega o ukrytej warstwie tekstowej PDF i niskiej pewnosci (sygnal, nie bramka)', () => {
    const w = evidenceWarnings(pdf({ hiddenTextLayerMismatch: true }));
    expect(w.map((x) => x.code)).toContain('hidden_text_layer');
    expect(w.find((x) => x.code === 'low_confidence')?.fieldKey).toBe('iban');
    expect(evidenceWarnings(pdf()).some((x) => x.code === 'hidden_text_layer')).toBe(false);
  });

  it('edycja zapisuje hashe starej i nowej wartosci oraz pii_ref, bez wartosci jawnych', async () => {
    const f = pdf().fields[1]!;
    const p = await buildFieldEdit(f, '27114020040000300201355387', sha256Hex);
    expect(p.oldHash).toMatch(/^[0-9a-f]{64}$/);
    expect(p.newHash).toMatch(/^[0-9a-f]{64}$/);
    expect(p.oldHash).not.toBe(p.newHash);
    expect(p.piiRef).toBe('pii:iban-1');
    expect(JSON.stringify(p)).not.toContain('6110901014');
    await expect(buildFieldEdit(f, f.value, sha256Hex)).rejects.toThrow('unchanged');
  });

  it('po edycji pozycja wraca do inboxu jako zmieniona', () => {
    const item = markEdited({ id: 'i1', changed: false, changedFields: [] }, 'gross');
    expect(item).toEqual({ id: 'i1', changed: true, changedFields: ['gross'] });
    expect(markEdited(item, 'gross').changedFields).toEqual(['gross']);
  });
});

describe('EvidenceView (SSR)', () => {
  it('renderuje pola ze zrodlem, bbox i ostrzezenie o warstwie tekstowej', () => {
    const html = renderToString(createElement(EvidenceView, { doc: pdf({ hiddenTextLayerMismatch: true }) }));
    expect(html).toContain('data-field="gross"');
    expect(html).toContain('strona 1');
    expect(html).toContain('data-bbox-for="gross"');
    expect(html).toContain('data-warning="hidden_text_layer"');
    expect(html).toContain('data-confidence="0.97"');
  });

  it('tryb KSeF wskazuje wezel XML', () => {
    const html = renderToString(createElement(EvidenceView, { doc: xml }));
    expect(html).toContain('data-mode="xml_node"');
    expect(html).toContain('/Faktura/Fa/P_15');
  });

  it('edycja inline: pole w trybie edycji to input z dostepna etykieta', () => {
    const html = renderToString(createElement(EvidenceView, { doc: pdf(), initialEditing: 'gross' }));
    expect(html).toContain('<input');
    expect(html).toContain('aria-label="Edytuj Brutto"');
  });
});
