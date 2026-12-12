import { Badge } from '../ui/components';
import { PageHeader, PersonChip, StateCard } from '../ui/ModuleFrame';
import {
  CLASSIFICATION_PL,
  STATUS_PL,
  filterByStatus,
  sortHits,
  versionDiffs,
  type DocStatus,
  type DocumentListed,
  type DocumentVersionView,
  type KbHitView,
  type WorkflowStepView,
} from './model';

const dash = (v: string | null | undefined): string => (v && v.length > 0 ? v : '-');

export function DocumentList({ documents, status = 'all', error }: { documents: DocumentListed[]; status?: DocStatus | 'all'; error?: string }) {
  const rows = filterByStatus(documents, status);
  return (
    <section className="card mf-page">
      <PageHeader slug="dokumenty" title="Dokumenty" description="Rejestr dokumentów z obiegiem akceptacji i historią wersji." />
      {error ? <StateCard kind="error" role="alert" testId="state-error" text={error} /> : null}
      {!error && rows.length === 0 ? <StateCard kind="empty" role="status" testId="state-empty" art="doc" text="Brak dokumentów." /> : null}
      {rows.length > 0 ? (
        <div className="mf-table-wrap">
        <table className="mf-table">
          <thead>
            <tr>
              <th>Numer</th>
              <th>Tytuł</th>
              <th>Typ</th>
              <th>Klasyfikacja</th>
              <th>Status</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((d) => (
              <tr key={d.id}>
                <td data-label="Numer">
                  <a href={`/dokumenty/${d.id}`}>{d.number}</a>
                </td>
                <td data-label="Tytuł">{d.title}</td>
                <td data-label="Typ">{d.doc_type}</td>
                <td data-label="Klasyfikacja">{CLASSIFICATION_PL[d.classification]}</td>
                <td data-label="Status">
                  <Badge {...(d.status === 'approved' ? { earned: true } : {})}>{STATUS_PL[d.status]}</Badge>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        </div>
      ) : null}
    </section>
  );
}

export function DocumentDetail({
  document,
  versions,
  steps,
}: {
  document: DocumentListed | null;
  versions: DocumentVersionView[];
  steps: WorkflowStepView[];
}) {
  if (!document) {
    return (
      <section className="card mf-page">
        <StateCard kind="error" role="alert" testId="state-error" text="Nie ma takiego dokumentu." />
      </section>
    );
  }
  const history = versionDiffs(versions);
  return (
    <section className="card mf-page">
      <PageHeader slug="dokumenty" title={`${document.number}: ${document.title}`} />
      <p className="mf-meta">
        Status: <strong>{STATUS_PL[document.status]}</strong>, klasyfikacja: {CLASSIFICATION_PL[document.classification]}, retencja: {document.retention_class}
      </p>
      <h2>Akceptacja</h2>
      {steps.length === 0 ? <p className="muted">Brak kroków akceptacji.</p> : null}
      <ol className="mf-steps">
        {steps.map((s) => (
          <li key={s.step_no}>
            Krok {s.step_no}: rola {s.required_role}, {s.status === 'approved' ? 'zatwierdzony' : s.status === 'rejected' ? 'odrzucony' : 'oczekuje'}
            {s.decided_by_person_id ? <> (<PersonChip id={s.decided_by_person_id} name={`Osoba ${s.decided_by_person_id.slice(0, 8)}`} kind="human" />)</> : ''}
          </li>
        ))}
      </ol>
      <h2>Historia wersji</h2>
      {history.length === 0 ? <p className="muted">Brak wersji.</p> : null}
      <ul className="mf-timeline">
        {history.map(({ version, changes }) => (
          <li key={version.id}>
            <strong>v{version.version_num}</strong> ({version.created_by_actor}, {version.created_at}) podpis: {version.signed_by_person_id ? 'tak' : 'brak'}, suma {version.checksum_sha256.slice(0, 12)}
            {changes.length > 0 ? (
              <ul>
                {changes.map((c) => (
                  <li key={c.field}>
                    {c.field}: {dash(c.from)} {'->'} {dash(c.to)}
                  </li>
                ))}
              </ul>
            ) : null}
          </li>
        ))}
      </ul>
    </section>
  );
}

export function KnowledgeResults({ query, hits, error }: { query: string; hits: KbHitView[]; error?: string }) {
  const sorted = sortHits(hits);
  return (
    <section className="card mf-page">
      <h2>Wiedza</h2>
      <form method="get" action="/dokumenty" className="mf-search">
        <label>
          Szukaj w bazie wiedzy <input name="q" defaultValue={query} />
        </label>
        <button type="submit">Szukaj</button>
      </form>
      {error ? <StateCard kind="error" role="alert" testId="state-error" text={error} /> : null}
      {!error && query && sorted.length === 0 ? <StateCard kind="empty" role="status" testId="state-empty" art="search" text="Brak wyników." /> : null}
      <ul className="mf-hits">
        {sorted.map((h) => (
          <li key={h.chunk_id}>
            <strong>{h.title}</strong> <Badge {...(h.trust === 'trusted' ? { earned: true } : { tone: 'warn' as const })}>{h.trust === 'trusted' ? 'zaufane' : 'niezaufane'}</Badge> <span>{h.snippet}</span>
          </li>
        ))}
      </ul>
    </section>
  );
}
