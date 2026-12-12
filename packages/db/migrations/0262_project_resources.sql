-- W49 Task 3: zasoby projektu (ludzie i agenci), przydzialy, nieobecnosci. Osoba tylko jako odnosnik ref_id;
-- po wniosku RODO ref_id = NULL, a nieobecnosci i przydzialy tej osoby sa usuwane (DELETE dla app_rw).

CREATE TABLE project_resources (
  id               uuid PRIMARY KEY,
  project_id       uuid NOT NULL REFERENCES projects (id),
  kind             text NOT NULL CHECK (kind IN ('human', 'agent')),
  ref_id           uuid,
  role             text NOT NULL CHECK (role IN ('manager', 'analyst', 'developer', 'tester', 'coordinator', 'agent')),
  capacity_per_day integer NOT NULL CHECK (capacity_per_day BETWEEN 1 AND 100)
);
CREATE UNIQUE INDEX project_resources_ref_uq ON project_resources (project_id, kind, ref_id) WHERE ref_id IS NOT NULL;

CREATE TABLE project_absences (
  id          uuid PRIMARY KEY,
  resource_id uuid NOT NULL REFERENCES project_resources (id),
  from_date   date NOT NULL,
  to_date     date NOT NULL,
  CHECK (to_date >= from_date),
  UNIQUE (resource_id, from_date, to_date)
);

CREATE TABLE project_assignments (
  id           uuid PRIMARY KEY,
  project_id   uuid NOT NULL REFERENCES projects (id),
  task_id      uuid NOT NULL REFERENCES project_wbs (id),
  resource_id  uuid NOT NULL REFERENCES project_resources (id),
  load_per_day integer NOT NULL CHECK (load_per_day BETWEEN 1 AND 100),
  status       text NOT NULL DEFAULT 'proposed' CHECK (status IN ('proposed', 'confirmed')),
  confirmed_by uuid,
  created_at   timestamptz NOT NULL,
  UNIQUE (task_id, resource_id),
  CHECK ((status = 'confirmed') = (confirmed_by IS NOT NULL))
);

GRANT SELECT, INSERT ON project_resources, project_absences, project_assignments TO app_rw;
GRANT UPDATE (ref_id) ON project_resources TO app_rw;
GRANT UPDATE (status, confirmed_by) ON project_assignments TO app_rw;
GRANT DELETE ON project_absences, project_assignments TO app_rw;
