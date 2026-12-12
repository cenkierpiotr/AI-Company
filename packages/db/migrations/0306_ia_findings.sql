-- W51 Task 6: ustalenia audytu. Zamkniecie ustalenia tylko przez czlowieka (closed_by NOT NULL gdy closed).

CREATE TABLE ia_findings (
  id         uuid PRIMARY KEY,
  audit_id   uuid NOT NULL REFERENCES ia_audits (id),
  title      text NOT NULL CHECK (length(title) BETWEEN 1 AND 200),
  severity   text NOT NULL CHECK (severity IN ('low', 'medium', 'high')),
  status     text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'closed')),
  closed_by  uuid,
  created_at timestamptz NOT NULL,
  updated_at timestamptz NOT NULL,
  CHECK ((status = 'closed') = (closed_by IS NOT NULL))
);
CREATE UNIQUE INDEX ia_findings_audit_title_uq ON ia_findings (audit_id, lower(title));
CREATE INDEX ia_findings_status_idx ON ia_findings (status);

GRANT SELECT, INSERT ON ia_findings TO app_rw;
GRANT UPDATE (status, closed_by, updated_at) ON ia_findings TO app_rw;
