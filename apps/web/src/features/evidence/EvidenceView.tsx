'use client';

import { useLayoutEffect, useRef, useState, type KeyboardEvent } from 'react';
import {
  buildFieldEdit,
  evidenceMode,
  evidenceWarnings,
  sha256Hex,
  sourceLabel,
  type EvidenceDocument,
  type EvidenceField,
  type FieldEditPayload,
} from './model';

export interface EvidenceViewProps {
  doc: EvidenceDocument;
  /** Zapis edycji: dostaje wylacznie hashe i pii_ref. */
  onEdit?: (payload: FieldEditPayload) => Promise<void> | void;
  /** Testy SSR: pole otwarte do edycji od startu. */
  initialEditing?: string | null;
}

/** R1-QS-07: pozycja ramki przez CSSOM (el.style.setProperty); atrybut style= w HTML z SSR blokuje CSP style-src. */
function BBoxMark({ fieldKey, bbox }: { fieldKey: string; bbox: { x: number; y: number; w: number; h: number } }) {
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.style.setProperty('left', `${bbox.x * 100}%`);
    el.style.setProperty('top', `${bbox.y * 100}%`);
    el.style.setProperty('width', `${bbox.w * 100}%`);
    el.style.setProperty('height', `${bbox.h * 100}%`);
  }, [bbox.x, bbox.y, bbox.w, bbox.h]);
  return <div ref={ref} className="ev-bbox" data-bbox-for={fieldKey} data-bbox={`${bbox.x},${bbox.y},${bbox.w},${bbox.h}`} />;
}

function FieldRow({
  field,
  editing,
  onStart,
  onCancel,
  onCommit,
}: {
  field: EvidenceField;
  editing: boolean;
  onStart: () => void;
  onCancel: () => void;
  onCommit: (value: string) => void;
}) {
  const [draft, setDraft] = useState(field.value);
  const onKey = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter') onCommit(draft);
    if (e.key === 'Escape') onCancel();
  };
  return (
    <li data-field={field.key} aria-label={field.label}>
      <span className="ev-label">{field.label}</span>{' '}
      {editing ? (
        <input aria-label={`Edytuj ${field.label}`} value={draft} onChange={(e) => setDraft(e.target.value)} onKeyDown={onKey} />
      ) : (
        <button type="button" className="ev-value" onClick={onStart} aria-label={`Edytuj ${field.label}`}>
          {field.value}
        </button>
      )}
      {field.confidence !== null ? (
        <small className="ev-conf" data-confidence={field.confidence}>
          pewność {Math.round(field.confidence * 100)}%
        </small>
      ) : null}
      <small className="ev-source" data-source={field.source?.kind ?? 'none'}>
        {sourceLabel(field.source)}
      </small>
    </li>
  );
}

export function EvidenceView({ doc, onEdit, initialEditing = null }: EvidenceViewProps) {
  const [current, setCurrent] = useState(doc);
  const [editing, setEditing] = useState<string | null>(initialEditing);
  const mode = evidenceMode(current);
  const warnings = evidenceWarnings(current);

  const commit = async (field: EvidenceField, value: string) => {
    if (value === field.value) {
      setEditing(null);
      return;
    }
    const payload = await buildFieldEdit(field, value, sha256Hex);
    await onEdit?.(payload);
    setCurrent({ ...current, fields: current.fields.map((f) => (f.key === field.key ? { ...f, value } : f)) } as EvidenceDocument);
    setEditing(null);
  };

  return (
    <section className="ev-root" aria-label="Dowod: dokument i wyciagniete pola" data-mode={mode}>
      {warnings.length > 0 ? (
        <ul role="alert" className="ev-warnings">
          {warnings.map((w, i) => (
            <li key={`${w.code}-${w.fieldKey ?? i}`} data-warning={w.code}>
              {w.message}
            </li>
          ))}
        </ul>
      ) : null}
      <div className="ev-split">
        <div className="ev-document" aria-label={mode === 'xml_node' ? 'Drzewo XML faktury KSeF' : 'Podglad dokumentu'}>
          {current.kind === 'pdf' ? (
            <div className="ev-page" data-blob={current.blobRef}>
              {current.fields.map((f) =>
                f.source?.kind === 'bbox' ? (
                  <BBoxMark key={f.key} fieldKey={f.key} bbox={f.source.bbox} />
                ) : null,
              )}
            </div>
          ) : (
            <ul className="ev-xml">
              {current.fields.map((f) => (
                <li key={f.key} data-xml-node={f.source?.kind === 'xml_node' ? f.source.path : ''}>
                  <code>{f.source?.kind === 'xml_node' ? f.source.path : ''}</code>
                </li>
              ))}
            </ul>
          )}
        </div>
        <ul className="ev-fields">
          {current.fields.map((f) => (
            <FieldRow
              key={f.key}
              field={f}
              editing={editing === f.key}
              onStart={() => setEditing(f.key)}
              onCancel={() => setEditing(null)}
              onCommit={(v) => void commit(f, v)}
            />
          ))}
        </ul>
      </div>
    </section>
  );
}
