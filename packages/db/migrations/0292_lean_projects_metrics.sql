-- W49 lean-sixsigma: projekty DMAIC i wskazniki procesu. Sponsor i black belt to tylko odnosniki (uuid) do pii_vault.
-- Faza przesuwa sie wylacznie o jeden krok (po zatwierdzeniu bramki przez czlowieka, ls_gates); kb_ref tylko po zamknieciu.
-- Konwencja repo: bez RLS (uprawnienia kolumnowe dla app_rw).

CREATE TABLE ls_projects (
  id             uuid PRIMARY KEY,
  title          text NOT NULL CHECK (length(title) BETWEEN 1 AND 200),
  problem        text CHECK (problem IS NULL OR length(problem) BETWEEN 1 AND 2000),
  goal           text CHECK (goal IS NULL OR length(goal) BETWEEN 1 AND 2000),
  sponsor_ref    uuid,
  black_belt_ref uuid,
  phase          text NOT NULL DEFAULT 'define' CHECK (phase IN ('define', 'measure', 'analyze', 'improve', 'control', 'closed')),
  kb_ref         uuid,
  created_at     timestamptz NOT NULL,
  updated_at     timestamptz NOT NULL,
  CHECK (phase = 'define' OR (problem IS NOT NULL AND goal IS NOT NULL)),
  CHECK (kb_ref IS NULL OR phase = 'closed'),
  UNIQUE (title)
);

CREATE TABLE ls_metrics (
  id         uuid PRIMARY KEY,
  project_id uuid NOT NULL REFERENCES ls_projects (id),
  name       text NOT NULL CHECK (length(name) BETWEEN 1 AND 200),
  unit       text NOT NULL CHECK (length(unit) BETWEEN 1 AND 50),
  baseline   double precision,
  target     double precision,
  direction  text NOT NULL CHECK (direction IN ('lower_better', 'higher_better')),
  created_at timestamptz NOT NULL,
  UNIQUE (project_id, name)
);
CREATE INDEX ls_metrics_project_idx ON ls_metrics (project_id);

GRANT SELECT, INSERT ON ls_projects, ls_metrics TO app_rw;
GRANT UPDATE (problem, goal, sponsor_ref, black_belt_ref, phase, kb_ref, updated_at) ON ls_projects TO app_rw;
GRANT UPDATE (baseline, target) ON ls_metrics TO app_rw;
