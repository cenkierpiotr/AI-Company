'use client';

import { useEffect, useState } from 'react';
import { apiFetch } from '../api/client';
import { StateCard } from '../ui/ModuleFrame';
import { STATUS_PL, type DocumentListed } from '../documents/model';

/** Lista dokumentów z linkiem do Canvas (UX-20). */
export function DocumentListView({ docs, error, loading }: { docs: DocumentListed[]; error?: string | undefined; loading?: boolean }) {
  return (
    <div className="tk" data-testid="doc-list">
      <p><a className="ui-btn" href="/documents">Nowy dokument</a></p>
      {loading ? <StateCard kind="loading" testId="docs-loading" role="status" text="Wczytuję dokumenty." /> : null}
      {error ? <StateCard kind="error" testId="docs-error" role="alert" text={error} /> : null}
      {!loading && !error && docs.length === 0 ? <StateCard kind="empty" testId="docs-empty" role="status" text="Nie ma jeszcze dokumentów do otwarcia." /> : null}
      {docs.length > 0 ? (
        <ul className="tk-list">
          {docs.map((d) => (
            <li key={d.id} className="tk-item">
              <span className="tk-t"><strong>{d.title}</strong><span className="muted">{STATUS_PL[d.status]}</span></span>
              <a className="ui-btn" data-variant="ghost" href={`/canvas/${d.id}`}>Otwórz</a>
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}

export function DocumentList() {
  const [docs, setDocs] = useState<DocumentListed[]>([]);
  const [error, setError] = useState<string | undefined>();
  const [loading, setLoading] = useState(true);
  useEffect(() => {
    apiFetch<{ documents: DocumentListed[] }>('/api/v1/documents')
      .then((r) => setDocs(r.documents))
      .catch(() => setError('Nie udało się wczytać dokumentów. Odśwież stronę.'))
      .finally(() => setLoading(false));
  }, []);
  return <DocumentListView docs={docs} error={error} loading={loading} />;
}
