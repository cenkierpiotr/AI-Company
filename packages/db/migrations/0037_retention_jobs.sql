-- G4: dzienny job retencji. Jeden wiersz na dzien lokalny (claim, bez podwojnych uruchomien).
CREATE TABLE retention_job_runs (
  run_date    date PRIMARY KEY,
  started_at  timestamptz NOT NULL DEFAULT now(),
  finished_at timestamptz,
  deleted     integer CHECK (deleted >= 0)
);

-- Purger usuwa zamkniete incydenty i ich terminy (0016 dawala tylko SELECT, 0033 INSERT/UPDATE).
GRANT DELETE ON incidents, statutory_deadlines TO app_rw;
GRANT SELECT, INSERT, UPDATE, DELETE ON retention_job_runs TO app_rw;
