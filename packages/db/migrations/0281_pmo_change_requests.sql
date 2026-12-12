-- W49 Task 6: change requests z analiza wplywu. Analize wykonuje agent change-analyst (kod, nie decyzja);
-- decyzja (approved/rejected) wylacznie czlowiek, po analizie. Poziomy wplywu bez jednostek.

CREATE TABLE pmo_change_requests (
  id              uuid PRIMARY KEY,
  project_id      uuid NOT NULL,
  project_title   text NOT NULL CHECK (length(project_title) BETWEEN 1 AND 200),
  title           text NOT NULL CHECK (length(title) BETWEEN 1 AND 200),
  description     text NOT NULL CHECK (length(description) BETWEEN 1 AND 2000),
  status          text NOT NULL DEFAULT 'submitted' CHECK (status IN ('submitted', 'analyzed', 'approved', 'rejected')),
  impact_schedule text CHECK (impact_schedule IN ('none', 'low', 'medium', 'high')),
  impact_scope    text CHECK (impact_scope IN ('none', 'low', 'medium', 'high')),
  impact_budget   text CHECK (impact_budget IN ('none', 'low', 'medium', 'high')),
  impact_risk     text CHECK (impact_risk IN ('none', 'low', 'medium', 'high')),
  impact_overall  text CHECK (impact_overall IN ('none', 'low', 'medium', 'high')),
  analysis        text CHECK (analysis IS NULL OR length(analysis) BETWEEN 1 AND 2000),
  requested_by    uuid NOT NULL,
  analyzed_by     uuid,
  decided_by      uuid,
  created_at      timestamptz NOT NULL,
  analyzed_at     timestamptz,
  decided_at      timestamptz,
  CHECK (status = 'submitted' OR impact_overall IS NOT NULL),
  CHECK (status NOT IN ('approved', 'rejected') OR decided_by IS NOT NULL),
  UNIQUE (project_id, title)
);
CREATE INDEX pmo_change_requests_project_idx ON pmo_change_requests (project_id, status);

GRANT SELECT, INSERT ON pmo_change_requests TO app_rw;
GRANT UPDATE (status, impact_schedule, impact_scope, impact_budget, impact_risk, impact_overall, analysis, analyzed_by, decided_by, analyzed_at, decided_at) ON pmo_change_requests TO app_rw;
