-- W49 lean-sixsigma: pomiary wskaznikow (before/after/control) i analiza przyczyn (5 Why, Pareto).
-- Pomiar jest idempotentny po (metric_id, stage, measured_on); data pomiaru to date (YYYY-MM-DD).

CREATE TABLE ls_measurements (
  id          uuid PRIMARY KEY,
  metric_id   uuid NOT NULL REFERENCES ls_metrics (id),
  project_id  uuid NOT NULL REFERENCES ls_projects (id),
  stage       text NOT NULL CHECK (stage IN ('before', 'after', 'control')),
  value       double precision NOT NULL,
  measured_on date NOT NULL,
  created_at  timestamptz NOT NULL,
  UNIQUE (metric_id, stage, measured_on)
);
CREATE INDEX ls_measurements_project_idx ON ls_measurements (project_id, stage);

CREATE TABLE ls_causes (
  id         uuid PRIMARY KEY,
  project_id uuid NOT NULL REFERENCES ls_projects (id),
  kind       text NOT NULL CHECK (kind IN ('why5', 'pareto')),
  cause      text NOT NULL CHECK (length(cause) BETWEEN 1 AND 500),
  frequency  integer NOT NULL DEFAULT 0 CHECK (frequency >= 0),
  why_level  integer CHECK (why_level IS NULL OR why_level BETWEEN 1 AND 5),
  is_root    boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL,
  CHECK ((kind = 'why5') = (why_level IS NOT NULL)),
  UNIQUE (project_id, kind, cause)
);

GRANT SELECT, INSERT ON ls_measurements, ls_causes TO app_rw;
GRANT UPDATE (is_root) ON ls_causes TO app_rw;
