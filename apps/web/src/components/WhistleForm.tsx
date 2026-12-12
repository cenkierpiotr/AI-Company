'use client';

import { useState, type FormEvent } from 'react';
import { ApiRequestError, parseApiError } from '../api/client';
import type { WhistleReportResponse } from '@acos/contracts';

// Formularz anonimowego zgłoszenia nieprawidłowości (M1-T15, dyrektywa 2025/2670).
// Celowo bez CSRF i bez cookie: endpoint publiczny, kanał nie identyfikuje zgłaszającego.
async function submitReport(content: string): Promise<WhistleReportResponse> {
  const res = await fetch('/api/v1/whistle/reports', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify({ content }),
  });
  const body: unknown = await res.json().catch(() => undefined);
  if (!res.ok) throw new ApiRequestError(parseApiError(body, res.status));
  return body as WhistleReportResponse;
}

export function WhistleForm() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | undefined>();
  const [caseNumber, setCaseNumber] = useState<string | undefined>();

  async function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const data = new FormData(e.currentTarget);
    setBusy(true);
    setError(undefined);
    try {
      const res = await submitReport(String(data.get('tresc') ?? ''));
      setCaseNumber(res.case_number);
    } catch (err) {
      const status = err instanceof ApiRequestError ? err.error.status : 0;
      setError(
        status === 429
          ? 'Zbyt wiele zgłoszeń w krótkim czasie. Spróbuj ponownie za kilkanaście minut.'
          : status === 400
            ? 'Treść zgłoszenia jest niepoprawna (pusta lub zbyt długa).'
            : 'Nie udało się wysłać zgłoszenia. Spróbuj ponownie.',
      );
    } finally {
      setBusy(false);
    }
  }

  if (caseNumber) {
    return (
      <div className="notice mf-notice" role="status">
        <h2>Zgłoszenie przyjęte</h2>
        <p>
          Twój numer sprawy: <strong>{caseNumber}</strong>. Zapisz go w bezpiecznym miejscu: służy do
          sprawdzenia statusu zgłoszenia i odbioru informacji zwrotnej, nie identyfikuje zgłaszającego.
        </p>
      </div>
    );
  }

  return (
    <form onSubmit={onSubmit} className="form mf-form" noValidate>
      <h2>Zgłoszenie nieprawidłowości</h2>
      {error ? (
        <p role="alert" className="form-error mf-banner" data-tone="danger">
          {error}
        </p>
      ) : null}
      <p className="mf-note">Kanał anonimowy: nie zbieramy adresu IP, przeglądarki ani żadnych danych identyfikujących.</p>
      <div className="field">
        <label htmlFor="tresc">Treść zgłoszenia</label>
        <textarea
          id="tresc"
          name="tresc"
          rows={8}
          required
          minLength={1}
          maxLength={20000}
          placeholder="Opisz nieprawidłowość: co się wydarzyło, gdzie, kiedy, kto może wiedzieć więcej."
        />
      </div>
      <button type="submit" disabled={busy}>
        Wyślij zgłoszenie
      </button>
    </form>
  );
}
