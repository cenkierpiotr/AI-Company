'use client';

import { useCallback, useState } from 'react';
import { ApiRequestError, apiFetch } from '../api/client';
import { batchSummary, buildBatchApproveBody, formatAmount, proposeUrl, type BatchProposalDto } from './batch';

// Paczka zatwierdzen: propozycja z serwera, odznaczanie pozycji, zatwierdzenie z Idempotency-Key.
export function BatchPanel() {
  const [intentType, setIntentType] = useState('');
  const [proposal, setProposal] = useState<BatchProposalDto | undefined>(undefined);
  const [excluded, setExcluded] = useState<ReadonlySet<string>>(new Set());
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);

  const fail = (e: unknown, fallback: string) =>
    setMessage(e instanceof ApiRequestError ? `${e.error.message} ${e.error.hint}` : fallback);

  const load = useCallback(async () => {
    if (!intentType.trim()) return;
    setBusy(true);
    try {
      setProposal(await apiFetch<BatchProposalDto>(proposeUrl(intentType.trim())));
      setExcluded(new Set());
      setMessage('');
    } catch (e) {
      fail(e, 'Nie udało się pobrać propozycji paczki.');
    } finally {
      setBusy(false);
    }
  }, [intentType]);

  const approve = useCallback(async () => {
    if (!proposal) return;
    const body = buildBatchApproveBody(intentType.trim(), proposal.batch, excluded);
    if (body.approval_ids.length === 0) return;
    setBusy(true);
    try {
      const r = await apiFetch<{ approved: number; rejected: unknown[] }>('/api/v1/inbox/batch/approve', {
        method: 'POST',
        body,
        headers: { 'Idempotency-Key': crypto.randomUUID() },
      });
      setMessage(`Zatwierdzono ${r.approved}, odrzucone przez serwer: ${r.rejected.length}.`);
      setProposal(undefined);
    } catch (e) {
      fail(e, 'Nie udało się zatwierdzić paczki.');
    } finally {
      setBusy(false);
    }
  }, [proposal, intentType, excluded]);

  const toggle = (id: string) =>
    setExcluded((cur) => {
      const n = new Set(cur);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });

  return (
    <section aria-label="Paczka zatwierdzeń" className="batch-panel">
      <h2>Paczka zatwierdzeń</h2>
      <label htmlFor="batch-type">Typ procesu</label>{' '}
      <input id="batch-type" value={intentType} onChange={(e) => setIntentType(e.target.value)} />{' '}
      <button type="button" className="secondary" disabled={busy || !intentType.trim()} onClick={() => void load()}>
        Pokaż propozycję
      </button>
      <div role="status" aria-live="polite">{message}</div>
      {proposal ? (
        <>
          <p data-testid="batch-summary">{batchSummary(proposal, excluded)}</p>
          <ul>
            {proposal.batch.map((i) => (
              <li key={i.approval_id}>
                <label>
                  <input type="checkbox" checked={!excluded.has(i.approval_id)} onChange={() => toggle(i.approval_id)} />{' '}
                  {i.vendor}: {formatAmount(i.amount_minor)}
                </label>
              </li>
            ))}
          </ul>
          {proposal.exceptions.length > 0 ? (
            <p className="muted">Wyjątki: {proposal.exceptions.map((e) => e.reason).join(', ')}</p>
          ) : null}
          <button type="button" disabled={busy || !proposal.rule || proposal.batch.length === excluded.size} onClick={() => void approve()}>
            Zatwierdź paczkę
          </button>
        </>
      ) : null}
    </section>
  );
}
