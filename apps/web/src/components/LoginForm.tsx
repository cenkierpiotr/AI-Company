'use client';

import { useEffect, useState, type FormEvent } from 'react';
import { ApiRequestError, login } from '../api/client';

export function LoginForm() {
  const [error, setError] = useState<string | undefined>();
  const [busy, setBusy] = useState(false);
  // Przed hydratacja natywny submit wyslalby GET /login?login=..&password=.. (haslo w URL); przycisk wlacza sie dopiero po hydratacji.
  const [ready, setReady] = useState(false);
  useEffect(() => setReady(true), []);

  async function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const data = new FormData(e.currentTarget);
    setBusy(true);
    setError(undefined);
    try {
      await login(String(data.get('login') ?? ''), String(data.get('password') ?? ''));
      window.location.assign('/');
    } catch (err) {
      const status = err instanceof ApiRequestError ? err.error.status : 0;
      setError(
        status === 429
          ? 'Zbyt wiele prób logowania. Spróbuj ponownie za kilka minut.'
          : status === 401 || status === 400
            ? 'Nieprawidłowy login lub hasło.'
            : 'Nie udało się zalogować. Spróbuj ponownie.',
      );
      setBusy(false);
    }
  }

  return (
    <form onSubmit={onSubmit} className="form" noValidate>
      {error ? (
        <p role="alert" className="form-error">
          {error}
        </p>
      ) : null}
      <div className="field">
        <label htmlFor="login">Login</label>
        <input id="login" name="login" type="text" autoComplete="username" required />
      </div>
      <div className="field">
        <label htmlFor="password">Hasło</label>
        <input id="password" name="password" type="password" autoComplete="current-password" required />
      </div>
      <button type="submit" disabled={busy || !ready}>
        Zaloguj się
      </button>
    </form>
  );
}
