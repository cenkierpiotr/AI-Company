-- M2-G5: trwala kolejka powiadomien chatops (wczesniej w pamieci, wpisy ginely przy restarcie).
-- Idempotencja: UNIQUE (person_id, dedupe_key). Retry: attempts + next_attempt_at, po max_attempts status 'dead'.
-- Tresc to wylacznie referencje (kind/channel/ref), bez PII.
-- Tabela powstala w 0012 (bez retry/idempotencji); kolejka trzyma tylko krotkotrwale referencje, wiec odtwarzamy ja w nowym ksztalcie.
DROP TABLE notification_queue;
CREATE TABLE notification_queue (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  person_id       uuid NOT NULL REFERENCES people (id),
  kind            text NOT NULL CHECK (kind IN ('info', 'approval', 'incident', 'statutory_deadline')),
  channel         text NOT NULL CHECK (channel IN ('default', 'alarm')),
  ref             text NOT NULL,
  dedupe_key      text NOT NULL,
  release_at      timestamptz NOT NULL,
  next_attempt_at timestamptz NOT NULL,
  attempts        integer NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  status          text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'released', 'dead')),
  last_error      text,
  created_at      timestamptz NOT NULL DEFAULT now(),
  released_at     timestamptz,
  UNIQUE (person_id, dedupe_key)
);

CREATE INDEX notification_queue_due_idx ON notification_queue (next_attempt_at, created_at) WHERE status = 'pending';

GRANT SELECT, INSERT, UPDATE ON notification_queue TO app_rw;
