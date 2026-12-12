-- W53 Task 53: raporty BI to szkice; rozeslanie/publikacja poza firme tylko po decyzji czlowieka innego niz autor.

CREATE TABLE bi_reports (
  id         uuid PRIMARY KEY,
  title      text NOT NULL CHECK (length(title) BETWEEN 1 AND 200),
  period     text NOT NULL CHECK (period ~ '^\d{4}(-(Q[1-4]|H[12]|(0[1-9]|1[0-2])))?$'),
  body       text NOT NULL CHECK (length(body) BETWEEN 1 AND 20000),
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
CREATE UNIQUE INDEX bi_reports_title_uq ON bi_reports (title) WHERE status <> 'rejected';

GRANT SELECT, INSERT ON bi_reports TO app_rw;
GRANT UPDATE (status, decided_by, decided_at, done_at) ON bi_reports TO app_rw;
