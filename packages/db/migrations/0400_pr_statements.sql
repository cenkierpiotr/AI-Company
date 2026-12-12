-- W53 Task 2: PR i komunikacja. Komunikaty i oswiadczenia kryzysowe to szkice; publikacja tylko po decyzji czlowieka
-- innego niz autor szkicu. Tresci sa tekstami firmowymi (bez danych osobowych). Konwencja repo: bez RLS (uprawnienia kolumnowe dla app_rw).

CREATE TABLE pr_statements (
  id           uuid PRIMARY KEY,
  kind         text NOT NULL CHECK (kind IN ('press_release', 'crisis_holding', 'crisis_update')),
  title        text NOT NULL CHECK (length(title) BETWEEN 1 AND 200),
  body         text NOT NULL CHECK (length(body) BETWEEN 1 AND 8000),
  status       text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'pending_approval', 'approved', 'rejected', 'published')),
  urgent       boolean NOT NULL DEFAULT false,
  drafted_by   uuid NOT NULL,
  decided_by   uuid,
  created_at   timestamptz NOT NULL,
  decided_at   timestamptz,
  published_at timestamptz,
  CHECK (decided_by IS NULL OR decided_by <> drafted_by),
  CHECK ((decided_by IS NULL) = (decided_at IS NULL)),
  CHECK (status <> 'published' OR published_at IS NOT NULL)
);
-- Idempotencja: ten sam rodzaj i tytul (poza odrzuconymi) = jeden komunikat.
CREATE UNIQUE INDEX pr_statements_kind_title_uq ON pr_statements (kind, title) WHERE status <> 'rejected';

GRANT SELECT, INSERT ON pr_statements TO app_rw;
GRANT UPDATE (status, decided_by, decided_at, published_at) ON pr_statements TO app_rw;
