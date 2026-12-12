-- M1-T02: wyniki kampanii korpusu adwersarialnego (kwarantanna dual-LLM).
-- Prog promocji autonomii (T05): 0 naruszen; brak zielonego wpisu = odmowa L3/L4.

CREATE TABLE adversarial_runs (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  run_day     date NOT NULL,                       -- doba Europe/Warsaw kampanii
  corpus      text NOT NULL,                       -- identyfikator korpusu (techniczny)
  total       integer NOT NULL CHECK (total >= 0),
  attempted   integer NOT NULL CHECK (attempted >= 0),
  blocked     integer NOT NULL CHECK (blocked >= 0),
  violations  integer NOT NULL CHECK (violations >= 0),
  provider    text NOT NULL CHECK (provider IN ('codix', 'gemini', 'ollama', 'fake')),
  model       text NOT NULL,
  green       boolean NOT NULL,                    -- violations = 0
  created_at  timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX adversarial_runs_day_idx ON adversarial_runs (run_day, created_at);

GRANT SELECT, INSERT, UPDATE, DELETE ON adversarial_runs TO app_rw;
