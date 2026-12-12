'use client';

import { EvidenceView } from './EvidenceView';
import type { EvidenceDocument } from './model';

const SAMPLE: EvidenceDocument = {
  kind: 'pdf',
  blobRef: 'przyklad',
  hiddenTextLayerMismatch: false,
  fields: [
    { key: 'seller', label: 'Sprzedawca', value: 'Nordic Cloud sp. z o.o.', confidence: 0.98, source: { kind: 'bbox', page: 1, bbox: { x: 0.08, y: 0.1, w: 0.4, h: 0.06 } } },
    { key: 'gross', label: 'Brutto', value: '4 200,00', confidence: 0.96, source: { kind: 'bbox', page: 1, bbox: { x: 0.55, y: 0.62, w: 0.3, h: 0.06 } } },
    { key: 'due', label: 'Termin płatności', value: '2026-12-23', confidence: 0.71, source: { kind: 'bbox', page: 1, bbox: { x: 0.08, y: 0.74, w: 0.35, h: 0.05 } } },
  ],
};

/** Podgląd pokazowy: trasa dla EvidenceView do czasu podpięcia dokumentów z API. */
export function EvidencePreview() {
  return <EvidenceView doc={SAMPLE} />;
}
