-- W51 Task 6: dzialania naprawcze do ustalen (follow-up). Termin jako date.

CREATE TABLE ia_actions (
  id          uuid PRIMARY KEY,
  finding_id  uuid NOT NULL REFERENCES ia_findings (id),
  description text NOT NULL CHECK (length(description) BETWEEN 1 AND 500),
  owner_id    uuid NOT NULL,
  due_date    date NOT NULL,
  status      text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'done')),
  created_at  timestamptz NOT NULL,
  updated_at  timestamptz NOT NULL
);
CREATE UNIQUE INDEX ia_actions_finding_desc_uq ON ia_actions (finding_id, lower(description));
CREATE INDEX ia_actions_due_idx ON ia_actions (due_date) WHERE status = 'open';

GRANT SELECT, INSERT ON ia_actions TO app_rw;
GRANT UPDATE (status, updated_at) ON ia_actions TO app_rw;
