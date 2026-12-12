'use client';

/** R1-QS-02: ostatnia linia obrony, gdy pada sam layout. Bez inline style (CSP). */
export default function GlobalError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return (
    <html lang="pl">
      <body data-ui="v2">
        <main role="alert" className="ui-page">
          <h1>Aplikacja chwilowo niedostępna</h1>
          <p>Spróbuj ponownie za chwilę.</p>
          {error.digest ? <p>Numer zdarzenia: <code>{error.digest}</code></p> : null}
          <button type="button" onClick={reset}>Spróbuj ponownie</button>
        </main>
      </body>
    </html>
  );
}
