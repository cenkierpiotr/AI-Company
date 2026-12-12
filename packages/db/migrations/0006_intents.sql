-- M0-T15: intencje agentów rozpatrywane przez policy-engine v0.
-- W M0 intencja kończy jako drafted (szkic + pozycja inboxu) albo rejected; statusu wykonania nie ma.
CREATE TABLE intents (
  id                       uuid PRIMARY KEY,
  type                     text NOT NULL,
  envelope                 jsonb NOT NULL,
  status                   text NOT NULL DEFAULT 'proposed' CHECK (status IN ('proposed', 'drafted', 'rejected')),
  requires_content_preview boolean NOT NULL DEFAULT false,
  decided_by               text,
  decided_at               timestamptz,
  created_at               timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT intents_decision_complete CHECK (
    (status = 'proposed' AND decided_by IS NULL AND decided_at IS NULL)
    OR (status <> 'proposed' AND decided_by IS NOT NULL AND decided_at IS NOT NULL)
  )
);

CREATE INDEX intents_status_idx ON intents (status, created_at);
