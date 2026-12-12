'use client';

import { apiFetch } from '../api/client';
import { Badge } from '../ui/components';
import { PageHeader, StateCard } from '../ui/ModuleFrame';
import { useAction } from '../components/useAction';
import { REASON_PL, gateState, reasonCounts, type CorrectionView, type PromptChangeView } from './model';

export function CorrectionsPanel({ corrections, error }: { corrections: CorrectionView[]; error?: string }) {
  const counts = reasonCounts(corrections);
  return (
    <section className="card mf-page">
      <PageHeader slug="eval" title="Korekty weryfikatorów" description="Zapisywane są wyłącznie hashe i kody powodu, bez treści i danych osobowych." />
      {error ? <StateCard kind="error" role="alert" testId="state-error" text={error} /> : null}
      {!error && corrections.length === 0 ? <StateCard kind="empty" role="status" testId="state-empty" art="shield" text="Brak korekt." /> : null}
      <ul className="mf-chips">
        {counts.map((c) => (
          <li key={c.reason}>
            {REASON_PL[c.reason] ?? c.reason}: {c.count}
          </li>
        ))}
      </ul>
      {corrections.length > 0 ? (
        <div className="mf-table-wrap">
        <table className="mf-table">
          <thead>
            <tr>
              <th>Encja</th>
              <th>Przed</th>
              <th>Po</th>
              <th>Powód</th>
              <th>Zbiór ewaluacyjny</th>
            </tr>
          </thead>
          <tbody>
            {corrections.map((r) => (
              <tr key={r.id}>
                <td data-label="Encja">{r.entity}</td>
                <td data-label="Przed">
                  <code className="mf-id">{(r.before_hash ?? '').slice(0, 10)}</code>
                </td>
                <td data-label="Po">
                  <code className="mf-id">{(r.after_hash ?? '').slice(0, 10)}</code>
                </td>
                <td data-label="Powód">{REASON_PL[r.reason_code] ?? r.reason_code}</td>
                <td data-label="Zbiór ewaluacyjny">{r.usable_for_eval ? 'tak' : 'nie'}</td>
              </tr>
            ))}
          </tbody>
        </table>
        </div>
      ) : null}
    </section>
  );
}

export function PromptGateRow({ change }: { change: PromptChangeView }) {
  const { busy, error, run } = useAction();
  const g = gateState(change);
  const post = (action: string) => run(() => apiFetch<void>(`/api/v1/prompt-changes/${change.id}/${action}`, { method: 'POST' }));
  return (
    <li className="mf-subcard">
      <strong>{change.prompt_id}</strong> ({(change.new_hash ?? '').slice(0, 10)}), zgłosił {change.proposed_by}, status: <Badge {...(change.status === 'active' ? { earned: true } : { tone: 'warn' as const })}>{change.status === 'active' ? 'aktywna' : 'propozycja'}</Badge>
      {g.blockers.length > 0 ? (
        <ul>
          {g.blockers.map((b) => (
            <li key={b}>{b}</li>
          ))}
        </ul>
      ) : null}
      {change.status === 'proposed' ? (
        <>
          <button type="button" disabled={busy} onClick={() => void post('regression')}>
            Uruchom regresję
          </button>
          <button type="button" disabled={busy || !g.canApprove} onClick={() => void post('approve')}>
            Zatwierdź
          </button>
          <button type="button" disabled={busy || !g.canActivate} onClick={() => void post('activate')}>
            Aktywuj
          </button>
        </>
      ) : null}
      {error ? (
        <p role="alert" className="mf-banner" data-tone="danger">
          {error}
        </p>
      ) : null}
    </li>
  );
}

export function PromptGatePanel({ changes, error }: { changes: PromptChangeView[]; error?: string }) {
  return (
    <section className="card mf-page">
      <h2>Bramka zmian promptów</h2>
      <p className="muted">Zmiana promptu produkcyjnego wymaga zielonej regresji i zatwierdzenia człowieka. Automatycznej aktywacji brak.</p>
      {error ? <StateCard kind="error" role="alert" testId="state-error-gate" text={error} /> : null}
      {!error && changes.length === 0 ? <StateCard kind="empty" role="status" testId="state-empty-gate" art="shield" text="Brak zmian do przeglądu." /> : null}
      <ul className="mf-list">
        {changes.map((c) => (
          <PromptGateRow key={c.id} change={c} />
        ))}
      </ul>
    </section>
  );
}
