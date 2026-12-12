-- M2-T05: komunikacja wewnetrzna (watki) z limitem causation_depth.
-- Numer 0025 przydzielony zadaniu (plan: 0205). Wiadomosci to zdarzenia evt.internal.message
-- (koperta z causation_depth), wiec NIE ma tu rownoleglej tabeli wiadomosci.

CREATE TABLE internal_threads (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  -- Techniczny tytul watku (kod/nazwa zadania), nie tresc wiadomosci i nie dane osobowe.
  subject       text NOT NULL CHECK (char_length(subject) BETWEEN 1 AND 120),
  -- Zespol (tabela teams powstaje w M2-T06, dlatego bez klucza obcego).
  team_id       uuid,
  created_by    uuid NOT NULL,
  status        text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'paused', 'closed')),
  -- Kod techniczny wstrzymania (np. depth_exceeded, cycle_detected), bez wolnego tekstu.
  paused_reason text,
  paused_at     timestamptz,
  created_at    timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT internal_threads_paused_consistent CHECK (
    (status = 'paused' AND paused_reason IS NOT NULL AND paused_at IS NOT NULL)
    OR (status <> 'paused')
  )
);

CREATE INDEX internal_threads_status_idx ON internal_threads (status);

CREATE TABLE thread_participants (
  thread_id        uuid NOT NULL REFERENCES internal_threads (id) ON DELETE CASCADE,
  participant_kind text NOT NULL CHECK (participant_kind IN ('human', 'agent')),
  participant_id   uuid NOT NULL,
  joined_at        timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (thread_id, participant_kind, participant_id)
);

-- Rodowod wiadomosci (BEZ tresci): wylacznie to, co potrzebne do liczenia glebokosci,
-- wykrywania cykli i propagacji taintu. Tresc wiadomosci zyje w zdarzeniu evt.internal.message.
CREATE TABLE internal_message_lineage (
  id            uuid PRIMARY KEY,
  thread_id     uuid NOT NULL REFERENCES internal_threads (id),
  causation_id  uuid NOT NULL,
  depth         int NOT NULL CHECK (depth BETWEEN 0 AND 5),
  from_kind     text NOT NULL CHECK (from_kind IN ('human', 'agent')),
  from_id       uuid NOT NULL,
  to_kind       text NOT NULL CHECK (to_kind IN ('human', 'agent')),
  to_id         uuid NOT NULL,
  taint         text NOT NULL CHECK (taint IN ('trusted', 'internal', 'untrusted')),
  created_at    timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX internal_message_lineage_thread_cause_idx ON internal_message_lineage (thread_id, causation_id);

-- Zadania moga nalezec do watku.
ALTER TABLE tasks ADD COLUMN thread_id uuid REFERENCES internal_threads (id);
CREATE INDEX tasks_thread_idx ON tasks (thread_id) WHERE thread_id IS NOT NULL;

-- Limit glebokosci lancucha przyczynowego (domyslnie 5, nie wiecej niz twardy sufit koperty).
INSERT INTO instance_settings (key, value) VALUES ('max_causation_depth', '5'::jsonb)
ON CONFLICT (key) DO NOTHING;

ALTER TABLE instance_settings
  ADD CONSTRAINT max_causation_depth_range
  CHECK (key <> 'max_causation_depth' OR (jsonb_typeof(value) = 'number'
    AND (value #>> '{}')::int BETWEEN 1 AND 5));

GRANT SELECT, INSERT, UPDATE ON internal_threads, thread_participants TO app_rw;
GRANT SELECT, INSERT ON internal_message_lineage TO app_rw;
