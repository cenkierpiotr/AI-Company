-- R-24 (F-33): trwaly ledger taint wspoldzielony miedzy instancjami core (zastepuje mape w pamieci procesu).
-- Tylko identyfikator agenta (uuid) i kod zrodla taint (np. system:db.tasks); bez tresci i PII.
CREATE TABLE mcp_taint_ledger (
  agent_id    uuid NOT NULL,
  source_code text NOT NULL CHECK (source_code ~ '^[A-Za-z0-9_.:-]{1,120}$'),
  noted_at    timestamptz NOT NULL,
  PRIMARY KEY (agent_id, source_code)
);
CREATE INDEX mcp_taint_ledger_noted_idx ON mcp_taint_ledger (noted_at);
