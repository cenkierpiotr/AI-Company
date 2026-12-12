-- W53 Task 3: relacje inwestorskie. Komunikaty dla inwestorow to szkice; publikacja tylko po decyzji czlowieka innego niz autor.
-- Tresci sa tekstami firmowymi (bez danych osobowych). Konwencja repo: bez RLS (uprawnienia kolumnowe dla app_rw).

CREATE TABLE ir_announcements (
  id         uuid PRIMARY KEY,
  title      text NOT NULL CHECK (length(title) BETWEEN 1 AND 200),
  body       text NOT NULL CHECK (length(body) BETWEEN 1 AND 8000),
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
CREATE UNIQUE INDEX ir_announcements_title_uq ON ir_announcements (title) WHERE status <> 'rejected';

GRANT SELECT, INSERT ON ir_announcements TO app_rw;
GRANT UPDATE (status, decided_by, decided_at, done_at) ON ir_announcements TO app_rw;
