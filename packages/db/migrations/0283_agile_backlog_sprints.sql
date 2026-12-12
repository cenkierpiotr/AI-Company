-- W49 agile: backlog produktu i sprinty. Projekt to tylko odnosnik (project_id + tytul), bo modul projects jest osobny.
-- Start i zamkniecie sprintu to decyzje czlowieka (started_by / closed_by). Story points wg Fibonacciego.
-- Konwencja repo: bez RLS (uprawnienia kolumnowe dla app_rw). Dane osobowe tylko jako owner_ref (uuid, pii_vault).

CREATE TABLE agile_sprints (
  id            uuid PRIMARY KEY,
  project_id    uuid NOT NULL,
  project_title text NOT NULL CHECK (length(project_title) BETWEEN 1 AND 200),
  name          text NOT NULL CHECK (length(name) BETWEEN 1 AND 200),
  goal          text NOT NULL CHECK (length(goal) BETWEEN 1 AND 1000),
  start_on      date NOT NULL,
  end_on        date NOT NULL,
  status        text NOT NULL DEFAULT 'planned' CHECK (status IN ('planned', 'active', 'closed')),
  started_by    uuid,
  closed_by     uuid,
  created_at    timestamptz NOT NULL,
  CHECK (start_on < end_on),
  CHECK (status = 'planned' OR started_by IS NOT NULL),
  CHECK ((status = 'closed') = (closed_by IS NOT NULL)),
  UNIQUE (project_id, name)
);
-- Najwyzej jeden aktywny sprint na projekt.
CREATE UNIQUE INDEX agile_sprints_one_active_idx ON agile_sprints (project_id) WHERE status = 'active';

CREATE TABLE agile_backlog_items (
  id            uuid PRIMARY KEY,
  project_id    uuid NOT NULL,
  project_title text NOT NULL CHECK (length(project_title) BETWEEN 1 AND 200),
  title         text NOT NULL CHECK (length(title) BETWEEN 1 AND 200),
  description   text NOT NULL CHECK (length(description) BETWEEN 1 AND 2000),
  points        integer NOT NULL CHECK (points IN (1, 2, 3, 5, 8, 13, 21)),
  priority      integer NOT NULL CHECK (priority BETWEEN 1 AND 100000),
  status        text NOT NULL DEFAULT 'backlog' CHECK (status IN ('backlog', 'in_sprint', 'done')),
  sprint_id     uuid REFERENCES agile_sprints (id),
  owner_ref     uuid,
  done_on       date,
  created_at    timestamptz NOT NULL,
  updated_at    timestamptz NOT NULL,
  CHECK ((status = 'backlog') = (sprint_id IS NULL)),
  CHECK ((status = 'done') = (done_on IS NOT NULL)),
  UNIQUE (project_id, title)
);
CREATE INDEX agile_backlog_items_project_idx ON agile_backlog_items (project_id, priority);
CREATE INDEX agile_backlog_items_sprint_idx ON agile_backlog_items (sprint_id);

GRANT SELECT, INSERT ON agile_sprints, agile_backlog_items TO app_rw;
GRANT UPDATE (status, started_by, closed_by) ON agile_sprints TO app_rw;
GRANT UPDATE (priority, status, sprint_id, owner_ref, done_on, updated_at) ON agile_backlog_items TO app_rw;
