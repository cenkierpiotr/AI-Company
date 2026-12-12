'use client';

import { useState, type FormEvent } from 'react';
import { ApiRequestError, apiFetch } from '../api/client';

export const AI_LEGAL_WARNING =
  'Wyłączenie oznaczenia "AI" może naruszać art. 50 AI Act i obciąża Cię odpowiedzialnością. Stopka i metadane maszynowe zostają włączone.';

// Panel ustawień admina: etykieta "(AI)" nadawcy (art. 50 AI Act). Stopka i metadane
// nie są konfigurowalne; wyłączenie wymaga potwierdzenia ostrzeżenia prawnego.
export function AiLabelSettingsForm({ enabled }: { enabled: boolean }) {
  const [confirmed, setConfirmed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | undefined>();
  const [notice, setNotice] = useState<string | undefined>();

  async function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setBusy(true);
    setError(undefined);
    setNotice(undefined);
    try {
      await apiFetch('/admin/ai-label', {
        method: 'POST',
        body: { enabled: !enabled, confirm_acknowledged: confirmed, reason: 'zmiana z panelu ustawień' },
      });
      window.location.reload();
    } catch (err) {
      const hint = err instanceof ApiRequestError ? err.error.hint : 'Nie udało się zapisać ustawienia. Spróbuj ponownie.';
      setError(hint);
      setBusy(false);
    }
  }

  return (
    <form onSubmit={onSubmit} className="form set-form" noValidate>
      {error ? (
        <p role="alert" className="form-error">
          {error}
        </p>
      ) : null}
      {notice ? <p>{notice}</p> : null}
      <div className="field">
        <label htmlFor="ai-label-state">Oznaczenie nadawcy</label>
        <input id="ai-label-state" name="state" type="text" value={enabled ? 'Włączone: nazwa nadawcy zawiera dodatek "AI"' : 'Wyłączone'} readOnly />
      </div>
      <p role="note" className="set-warn">{AI_LEGAL_WARNING}</p>
      <p className="muted">Treść tworzona przez sztuczną inteligencję zawsze ma stopkę. To ustawienie dotyczy tylko nazwy nadawcy.</p>
      {enabled ? (
        <>
          <div className="field">
            <input
              id="ai-label-confirm"
              name="confirm"
              type="checkbox"
              checked={confirmed}
              onChange={(e) => setConfirmed(e.currentTarget.checked)}
            />
            <label htmlFor="ai-label-confirm" className="set-check-label">
              Rozumiem ryzyko prawne i biorę odpowiedzialność za wyłączenie oznaczenia.
            </label>
          </div>
          <button type="submit" disabled={busy || !confirmed}>
            Wyłącz oznaczenie
          </button>
        </>
      ) : (
        <button type="submit" disabled={busy}>
          Włącz oznaczenie
        </button>
      )}
    </form>
  );
}
