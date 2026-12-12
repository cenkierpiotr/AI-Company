/**
 * M3-T07: model Visual Evidence. Czysta logika (bez DOM): pola wraz ze zrodlem, ostrzezenia, edycja.
 * Wartosci jawne nie opuszczaja przegladarki w zapisie edycji: na serwer ida wylacznie hashe i pii_ref.
 */
export interface BBox {
  /** Ulamki strony 0..1: x, y, szerokosc, wysokosc. */
  x: number;
  y: number;
  w: number;
  h: number;
}

export type FieldSource =
  | { kind: 'bbox'; page: number; bbox: BBox }
  | { kind: 'xml_node'; path: string };

export interface EvidenceField {
  key: string;
  label: string;
  value: string;
  /** Pewnosc ekstrakcji 0..1: sygnal pomocniczy (meta), nie bramka. */
  confidence: number | null;
  source: FieldSource | null;
  piiRef?: string;
}

export type EvidenceDocument =
  | { kind: 'pdf'; blobRef: string; hiddenTextLayerMismatch: boolean; fields: EvidenceField[] }
  | { kind: 'ksef_xml'; fields: EvidenceField[] };

export type EvidenceMode = 'image' | 'xml_node';

export function evidenceMode(doc: EvidenceDocument): EvidenceMode {
  return doc.kind === 'ksef_xml' ? 'xml_node' : 'image';
}

export function sourceLabel(src: FieldSource | null): string {
  if (src === null) return 'brak wskazania zrodla';
  return src.kind === 'xml_node' ? `węzeł XML ${src.path}` : `strona ${src.page}`;
}

/** Pole bez wskazania zrodla jest niedozwolone w widoku dowodowym. */
export function fieldsMissingSource(doc: EvidenceDocument): string[] {
  return doc.fields.filter((f) => f.source === null).map((f) => f.key);
}

export interface EvidenceWarning {
  code: 'hidden_text_layer' | 'low_confidence' | 'missing_source';
  fieldKey?: string;
  message: string;
}

export const LOW_CONFIDENCE = 0.8;

export function evidenceWarnings(doc: EvidenceDocument): EvidenceWarning[] {
  const out: EvidenceWarning[] = [];
  if (doc.kind === 'pdf' && doc.hiddenTextLayerMismatch) {
    out.push({
      code: 'hidden_text_layer',
      message: 'Warstwa tekstowa PDF rozni sie od obrazu: tekst moze byc ukryty. Sprawdz dokument recznie.',
    });
  }
  for (const f of doc.fields) {
    if (f.source === null) out.push({ code: 'missing_source', fieldKey: f.key, message: `Pole ${f.label} nie ma wskazania zrodla.` });
    if (f.confidence !== null && f.confidence < LOW_CONFIDENCE) {
      out.push({ code: 'low_confidence', fieldKey: f.key, message: `Niska pewność pola ${f.label}.` });
    }
  }
  return out;
}

export type Hasher = (value: string) => Promise<string>;

export interface FieldEditPayload {
  field: string;
  oldHash: string;
  newHash: string;
  piiRef: string | null;
}

export async function buildFieldEdit(field: EvidenceField, newValue: string, hash: Hasher): Promise<FieldEditPayload> {
  const [oldHash, newHash] = await Promise.all([hash(field.value), hash(newValue)]);
  if (oldHash === newHash) throw new Error('unchanged');
  return { field: field.key, oldHash, newHash, piiRef: field.piiRef ?? null };
}

/** SHA-256 w przegladarce i w Node 20+ (globalny crypto.subtle). */
export const sha256Hex: Hasher = async (value) => {
  const buf = await globalThis.crypto.subtle.digest('SHA-256', new TextEncoder().encode(value));
  return Array.from(new Uint8Array(buf), (b) => b.toString(16).padStart(2, '0')).join('');
};

export interface InboxItemState {
  id: string;
  changed: boolean;
  changedFields: string[];
}

/** Po edycji pozycja wraca do inboxu jako zmieniona (wymaga ponownej decyzji). */
export function markEdited(item: InboxItemState, field: string): InboxItemState {
  return {
    ...item,
    changed: true,
    changedFields: item.changedFields.includes(field) ? item.changedFields : [...item.changedFields, field],
  };
}

export function applyEditToDocument(doc: EvidenceDocument, field: string, newValue: string): EvidenceDocument {
  const fields = doc.fields.map((f) => (f.key === field ? { ...f, value: newValue } : f));
  return { ...doc, fields } as EvidenceDocument;
}
