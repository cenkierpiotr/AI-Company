'use client';

import { useState } from 'react';
import { apiFetch } from '../api/client';
import { PageHeader } from '../ui/ModuleFrame';
import { interpretCanvasError, resolveConflict, type CanvasOutcome, type FieldDiffView } from './conflict';

export interface CanvasDocView {
  id: string;
  version: number;
  fields: Record<string, string>;
  lockedBy: string | null;
  lockExpiresAt: string | null;
}

type Choose = (field: string, c: 'mine' | 'theirs') => void;

export function ConflictDiff({ diff, onChoose }: { diff: FieldDiffView[]; onChoose?: Choose | undefined }) {
  if (diff.length === 0) return <p className="muted">Brak różnic w polach.</p>;
  return (
    <div className="mf-table-wrap">
    <table className="mf-table">
      <thead>
        <tr>
          <th>Pole</th>
          <th>Aktualna</th>
          <th>Twoja</th>
          {onChoose ? <th>Zachowaj</th> : null}
        </tr>
      </thead>
      <tbody>
        {diff.map((d) => (
          <tr key={d.field}>
            <td data-label="Pole">{d.field}</td>
            <td data-label="Aktualna">
              <del>{d.current ?? '(brak)'}</del>
            </td>
            <td data-label="Twoja">
              <ins>{d.attempted}</ins>
            </td>
            {onChoose ? (
              <td data-label="Zachowaj">
                <button type="button" onClick={() => onChoose(d.field, 'theirs')}>
                  Aktualną
                </button>
                <button type="button" onClick={() => onChoose(d.field, 'mine')}>
                  Moją
                </button>
              </td>
            ) : null}
          </tr>
        ))}
      </tbody>
    </table>
    </div>
  );
}

export function CanvasStatusBanner({ outcome, onChoose }: { outcome: CanvasOutcome | undefined; onChoose?: Choose }) {
  if (!outcome) return null;
  if (outcome.kind === 'locked') {
    return (
      <p role="alert" data-status="423" className="mf-banner" data-tone="warn">
        Dokument jest zablokowany przez {outcome.lockedBy}. Spróbuj ponownie po wygaśnięciu blokady.
      </p>
    );
  }
  if (outcome.kind === 'error') return <p role="alert" className="mf-banner" data-tone="danger">{outcome.message}</p>;
  return (
    <div role="alert" data-status="409" className="mf-banner" data-tone="warn">
      <p>Konflikt wersji: aktualna wersja to {outcome.currentVersion}. Wybierz, które wartości zachować.</p>
      <ConflictDiff diff={outcome.diff} onChoose={onChoose} />
    </div>
  );
}

export function CanvasEditor({ doc }: { doc: CanvasDocView }) {
  const [current, setCurrent] = useState(doc);
  const [fields, setFields] = useState<Record<string, string>>(doc.fields);
  const [outcome, setOutcome] = useState<CanvasOutcome | undefined>();
  const [choices, setChoices] = useState<Record<string, 'mine' | 'theirs'>>({});
  const [busy, setBusy] = useState(false);

  async function save(next: Record<string, string>, baseVersion: number) {
    setBusy(true);
    try {
      const saved = await apiFetch<CanvasDocView>(`/api/v1/canvas/${current.id}`, { method: 'PUT', body: { base_version: baseVersion, fields: next } });
      setCurrent(saved);
      setFields(saved.fields);
      setOutcome(undefined);
      setChoices({});
    } catch (err) {
      setOutcome(interpretCanvasError(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="card mf-page">
      <PageHeader slug="canvas" title={`Canvas ${current.id}`} description={`Wersja ${current.version}`} />
      <CanvasStatusBanner outcome={outcome} onChoose={(f, c) => setChoices({ ...choices, [f]: c })} />
      {Object.entries(fields).map(([k, v]) => (
        <label key={k} className="mf-field">
          <span className="ui-label">{k}</span> <textarea value={v} onChange={(e) => setFields({ ...fields, [k]: e.target.value })} />
        </label>
      ))}
      {outcome?.kind === 'conflict' ? (
        <button type="button" disabled={busy} onClick={() => void save(resolveConflict(fields, outcome.diff, choices), outcome.currentVersion)}>
          Zapisz rozwiązanie konfliktu
        </button>
      ) : (
        <button type="button" disabled={busy || outcome?.kind === 'locked'} onClick={() => void save(fields, current.version)}>
          Zapisz
        </button>
      )}
    </section>
  );
}
