-- 0008_ingest: dziennik przyjętych zdarzeń (M0-T22, POST /api/v1/events)
-- Koperta w `envelope` jest już zsanityzowana: wartości PII zastąpiono wskaźnikami pii_ref
-- do pii_vault. Tabela nie przechowuje jawnych danych osobowych.

CREATE TABLE events_received (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  event_id text NOT NULL,
  idempotency_key text NOT NULL,
  request_hash text NOT NULL,
  type text NOT NULL,
  source text NOT NULL,
  taint text NOT NULL CHECK (taint IN ('trusted', 'internal', 'untrusted')),
  causation_depth int NOT NULL CHECK (causation_depth >= 0 AND causation_depth <= 5),
  subject_id uuid,
  pii_refs uuid[] NOT NULL DEFAULT '{}',
  envelope jsonb NOT NULL,
  received_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT events_received_idempotency_key_uq UNIQUE (idempotency_key)
);
CREATE INDEX events_received_received_at_idx ON events_received (received_at);
CREATE INDEX events_received_type_idx ON events_received (type, received_at);
CREATE INDEX events_received_subject_idx ON events_received (subject_id) WHERE subject_id IS NOT NULL;

GRANT SELECT, INSERT ON events_received TO app_rw;
