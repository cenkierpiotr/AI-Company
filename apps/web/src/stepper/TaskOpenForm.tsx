'use client';

import { useState, type FormEvent } from 'react';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function TaskOpenForm() {
  const [error, setError] = useState<string | undefined>();
  function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const id = String(new FormData(e.currentTarget).get('task_id') ?? '').trim();
    if (!UUID.test(id)) {
      setError('Identyfikator zadania musi być UUID.');
      return;
    }
    window.location.assign(`/tasks/${id}/stepper`);
  }
  return (
    <form onSubmit={onSubmit} className="form mf-form" noValidate>
      {error ? (
        <p role="alert" className="form-error">
          {error}
        </p>
      ) : null}
      <div className="field">
        <label htmlFor="task_id">Identyfikator zadania</label>
        <input id="task_id" name="task_id" type="text" autoComplete="off" required />
      </div>
      <button type="submit">Pokaż postęp</button>
    </form>
  );
}
