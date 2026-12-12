-- W7: trwaly stan DAG procesow (sagi). Stan kroku (process_step_runs) i dziennik zdarzen (process_step_events, tylko dopisywanie).
-- Czas dostarcza Clock aplikacji (kolumny bez DEFAULT now()). Wyniki krokow nie moga zawierac PII (tylko identyfikatory i flagi).

ALTER TABLE process_instances DROP CONSTRAINT process_instances_status_check;
ALTER TABLE process_instances ADD CONSTRAINT process_instances_status_check
  CHECK (status IN ('pending', 'running', 'waiting', 'compensating', 'done', 'failed'));

CREATE TABLE process_step_runs (
  instance_id     uuid NOT NULL REFERENCES process_instances (id),
  step_id         text NOT NULL CHECK (step_id ~ '^[a-z][a-z0-9_]{0,63}$'),
  status          text NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'running', 'waiting', 'done', 'failed', 'skipped', 'compensated', 'compensation_failed')),
  attempts        int NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  output          jsonb,
  error_code      text CHECK (error_code IS NULL OR error_code ~ '^[a-z0-9_]{2,48}$'),
  deadline_at     timestamptz,
  next_attempt_at timestamptz,
  done_seq        int CHECK (done_seq IS NULL OR done_seq > 0),
  updated_at      timestamptz NOT NULL,
  PRIMARY KEY (instance_id, step_id)
);
CREATE INDEX process_step_runs_due_idx ON process_step_runs (deadline_at) WHERE status IN ('running', 'waiting');
CREATE INDEX process_step_runs_retry_idx ON process_step_runs (next_attempt_at) WHERE status = 'pending' AND next_attempt_at IS NOT NULL;

CREATE TABLE process_step_events (
  seq         bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  instance_id uuid NOT NULL REFERENCES process_instances (id),
  step_id     text CHECK (step_id IS NULL OR step_id ~ '^[a-z][a-z0-9_]{0,63}$'),
  event       text NOT NULL CHECK (event ~ '^[a-z_]{2,48}$'),
  detail      jsonb NOT NULL DEFAULT '{}'::jsonb,
  at          timestamptz NOT NULL
);
CREATE INDEX process_step_events_instance_idx ON process_step_events (instance_id, seq);

-- Bez DELETE i TRUNCATE; zdarzenia dodatkowo bez UPDATE (audyt niezmienny).
REVOKE DELETE, TRUNCATE ON process_step_runs FROM app_rw;
REVOKE UPDATE, DELETE, TRUNCATE ON process_step_events FROM app_rw;
