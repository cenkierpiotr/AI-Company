'use client';

import { useState, type FormEvent } from 'react';
import { ApiRequestError, apiFetch } from '../api/client';
import type { AiLiteracyRecord } from '@acos/contracts';

// Formularz potwierdzenia ukończenia modułu szkolenia AI literacy (art. 4 AI Act).
// person_id bierze się z sesji (serwer), nie z formularza.
export function AiLiteracyForm({ moduleId, label, description }: { moduleId: string; label: string; description: string }) {
  const [state, setState] = useState<'todo' | 'busy' | 'done'>('todo');
  const [error, setError] = useState<string | undefined>();

  async function onDone(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setState('busy');
    setError(undefined);
    try {
      await apiFetch<AiLiteracyRecord>('/api/v1/ai-literacy/records', { method: 'POST', body: { module: moduleId } });
      setState('done');
    } catch (err) {
      setState('todo');
      setError(err instanceof ApiRequestError ? err.error.message : 'Nie udało się zapisać ukończenia modułu.');
    }
  }

  return (
    <li className="module mf-subcard">
      <h3>{label}</h3>
      <p>{description}</p>
      {state === 'done' ? (
        <p className="ok">Moduł oznaczony jako ukończony.</p>
      ) : (
        <form onSubmit={onDone}>
          <button type="submit" disabled={state === 'busy'}>
            Oznacz jako ukończony
          </button>
          {error ? (
            <p role="alert" className="form-error mf-banner" data-tone="danger">
              {error}
            </p>
          ) : null}
        </form>
      )}
    </li>
  );
}
