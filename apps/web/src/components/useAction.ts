'use client';

import { useState } from 'react';
import { ApiRequestError } from '../api/client';

// Wspolny stan formularza: zajetosc, blad (z podpowiedzia z API) i przeladowanie po sukcesie.
export function useAction() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | undefined>();
  async function run(fn: () => Promise<unknown>): Promise<void> {
    setBusy(true);
    setError(undefined);
    try {
      await fn();
      window.location.reload();
    } catch (err) {
      setError(err instanceof ApiRequestError ? `${err.error.message} ${err.error.hint}` : err instanceof Error ? err.message : 'Nie udało się wykonać operacji.');
      setBusy(false);
    }
  }
  return { busy, error, run };
}
