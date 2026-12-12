-- W53 B+R: zgloszenia patentowe. Zgloszenie to szkic; zlozenie w urzedzie tylko po decyzji czlowieka innego niz autor.
-- Tresci sa tekstami firmowymi (bez danych osobowych). Konwencja repo: bez RLS (uprawnienia kolumnowe dla app_rw).

CREATE TABLE rd_patent_filings (
  id         uuid PRIMARY KEY,
  project_id uuid NOT NULL REFERENCES rd_projects (id),
  title      text NOT NULL CHECK (length(title) BETWEEN 1 AND 200),
  abstract   text NOT NULL CHECK (length(abstract) BETWEEN 1 AND 8000),
  status     text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'pending_approval', 'approved', 'rejected', 'done')),
  drafted_by uuid NOT NULL,
  decided_by uuid,
  created_at timestamptz NOT NULL,
  decided_at timestamptz,
  done_at    timestamptz,
  CHECK (decided_by IS NULL OR decided_by <> drafted_by),
  CHECK ((decided_by IS NULL) = (decided_at IS NULL)),
  CHECK (status <> 'done' OR done_at IS NOT NULL)
);
CREATE UNIQUE INDEX rd_patent_filings_title_uq ON rd_patent_filings (project_id, title) WHERE status <> 'rejected';

GRANT SELECT, INSERT ON rd_patent_filings TO app_rw;
GRANT UPDATE (status, decided_by, decided_at, done_at) ON rd_patent_filings TO app_rw;
