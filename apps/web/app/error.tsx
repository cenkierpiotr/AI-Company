'use client';

import { useEffect } from 'react';

/** R1-QS-02: błąd renderowania trasy zachowuje layout i nawigację, po polsku. */
export default function RouteError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  useEffect(() => {
    console.warn('route-error', error.digest ?? '');
  }, [error]);
  return (
    <section className="ui-page" role="alert">
      <h1>Coś poszło nie tak</h1>
      <p>Nie udało się pokazać tej strony. Spróbuj ponownie, a jeśli problem wraca, podaj numer zdarzenia obsłudze.</p>
      {error.digest ? <p className="muted">Numer zdarzenia: <code>{error.digest}</code></p> : null}
      <button type="button" onClick={reset}>Spróbuj ponownie</button>{' '}
      <a href="/">Wróć na pulpit</a>
    </section>
  );
}
