-- W49 Task 2: zaleznosci miedzy elementami WBS (FS z opoznieniem) do harmonogramu i sciezki krytycznej.
-- Cykle wykrywa serwis (test); baza pilnuje samozaleznosci i unikalnosci pary.

CREATE TABLE project_dependencies (
  project_id     uuid NOT NULL REFERENCES projects (id),
  predecessor_id uuid NOT NULL REFERENCES project_wbs (id),
  successor_id   uuid NOT NULL REFERENCES project_wbs (id),
  lag_days       integer NOT NULL DEFAULT 0 CHECK (lag_days BETWEEN 0 AND 365),
  PRIMARY KEY (predecessor_id, successor_id),
  CHECK (predecessor_id <> successor_id)
);
CREATE INDEX project_dependencies_project_idx ON project_dependencies (project_id);

GRANT SELECT, INSERT ON project_dependencies TO app_rw;
