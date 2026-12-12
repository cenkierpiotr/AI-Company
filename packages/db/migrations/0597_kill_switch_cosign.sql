-- Wnioski o potwierdzenie przez drugiego admina (engage kill switch dla agenta klasy critical).
CREATE TABLE kill_switch_cosign (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  agent_id     uuid NOT NULL REFERENCES agents (id),
  requested_by text NOT NULL,
  created_at   timestamptz NOT NULL DEFAULT now(),
  consumed_by  text,
  consumed_at  timestamptz,
  CHECK ((consumed_by IS NULL) = (consumed_at IS NULL))
);
CREATE INDEX kill_switch_cosign_agent_idx ON kill_switch_cosign (agent_id, created_at);
