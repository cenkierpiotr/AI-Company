-- W49 Task 1: projekty (PMO), WBS, kamienie milowe, bramki faz wg metodyki (waterfall/PRINCE2/PMBOK).
-- Osoby tylko jako odnosniki uuid (sponsor_id, manager_id); po wniosku RODO zerowane. Konwencja repo: bez RLS.

CREATE TABLE projects (
  id            uuid PRIMARY KEY,
  code          text NOT NULL UNIQUE CHECK (length(code) BETWEEN 1 AND 60),
  name          text NOT NULL CHECK (length(name) BETWEEN 1 AND 200),
  methodology   text NOT NULL CHECK (methodology IN ('waterfall', 'prince2', 'pmbok')),
  status        text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'proposed', 'active', 'closed')),
  current_phase text CHECK (current_phase IN ('requirements', 'design', 'implementation', 'testing', 'deployment', 'starting_up', 'initiating', 'controlling_stage', 'managing_delivery', 'closing', 'planning', 'executing', 'monitoring')),
  sponsor_id    uuid,
  manager_id    uuid,
  start_date    date NOT NULL,
  created_at    timestamptz NOT NULL,
  approved_by   uuid,
  approved_at   timestamptz,
  CHECK ((approved_by IS NULL) = (approved_at IS NULL)),
  CHECK (status NOT IN ('active', 'closed') OR approved_by IS NOT NULL)
);

CREATE TABLE project_gates (
  project_id uuid NOT NULL REFERENCES projects (id),
  phase      text NOT NULL CHECK (phase IN ('requirements', 'design', 'implementation', 'testing', 'deployment', 'starting_up', 'initiating', 'controlling_stage', 'managing_delivery', 'closing', 'planning', 'executing', 'monitoring')),
  status     text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'review', 'passed', 'rejected')),
  decided_by uuid,
  decided_at timestamptz,
  PRIMARY KEY (project_id, phase),
  CHECK ((decided_by IS NULL) = (decided_at IS NULL))
);

CREATE TABLE project_wbs (
  id            uuid PRIMARY KEY,
  project_id    uuid NOT NULL REFERENCES projects (id),
  parent_id     uuid REFERENCES project_wbs (id),
  code          text NOT NULL CHECK (code ~ '^[0-9]+(\.[0-9]+)*$'),
  name          text NOT NULL CHECK (length(name) BETWEEN 1 AND 200),
  phase         text NOT NULL CHECK (phase IN ('requirements', 'design', 'implementation', 'testing', 'deployment', 'starting_up', 'initiating', 'controlling_stage', 'managing_delivery', 'closing', 'planning', 'executing', 'monitoring')),
  duration_days integer NOT NULL CHECK (duration_days BETWEEN 1 AND 3650),
  status        text NOT NULL DEFAULT 'todo' CHECK (status IN ('todo', 'in_progress', 'done')),
  created_at    timestamptz NOT NULL,
  UNIQUE (project_id, code)
);
-- Idempotencja: ta sama nazwa pod tym samym rodzicem = jeden element.
CREATE UNIQUE INDEX project_wbs_sibling_name_uq ON project_wbs (project_id, COALESCE(parent_id, '00000000-0000-0000-0000-000000000000'::uuid), name);

CREATE TABLE project_milestones (
  id            uuid PRIMARY KEY,
  project_id    uuid NOT NULL REFERENCES projects (id),
  name          text NOT NULL CHECK (length(name) BETWEEN 1 AND 200),
  phase         text NOT NULL CHECK (phase IN ('requirements', 'design', 'implementation', 'testing', 'deployment', 'starting_up', 'initiating', 'controlling_stage', 'managing_delivery', 'closing', 'planning', 'executing', 'monitoring')),
  due_date      date NOT NULL,
  billing_minor bigint CHECK (billing_minor IS NULL OR billing_minor > 0),
  reached_at    timestamptz,
  reached_by    uuid,
  UNIQUE (project_id, name),
  CHECK ((reached_at IS NULL) = (reached_by IS NULL))
);

GRANT SELECT, INSERT ON projects, project_gates, project_wbs, project_milestones TO app_rw;
GRANT UPDATE (status, current_phase, sponsor_id, manager_id, approved_by, approved_at) ON projects TO app_rw;
GRANT UPDATE (status, decided_by, decided_at) ON project_gates TO app_rw;
GRANT UPDATE (status) ON project_wbs TO app_rw;
GRANT UPDATE (reached_at, reached_by) ON project_milestones TO app_rw;
