-- W51 Task 6: plan audytow wewnetrznych. Daty jako date (bez godzin). Brak DELETE: audyt sie zamyka.

CREATE TABLE ia_audits (
  id          uuid PRIMARY KEY,
  title       text NOT NULL CHECK (length(title) BETWEEN 1 AND 200),
  scope       text NOT NULL CHECK (length(scope) BETWEEN 1 AND 500),
  control_id  uuid REFERENCES controls (id),
  auditor_id  uuid NOT NULL,
  planned_for date NOT NULL,
  status      text NOT NULL DEFAULT 'planned' CHECK (status IN ('planned', 'in_progress', 'reported')),
  created_at  timestamptz NOT NULL,
  updated_at  timestamptz NOT NULL
);
CREATE UNIQUE INDEX ia_audits_title_date_uq ON ia_audits (lower(title), planned_for);

GRANT SELECT, INSERT ON ia_audits TO app_rw;
GRANT UPDATE (status, updated_at) ON ia_audits TO app_rw;
