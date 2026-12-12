-- Stan plaszczyzny sterowania (audyt gotowosci produkcyjnej v2, B2): agenci tworzeni przez REST (szkice),
-- wnioski o aktywacje/rejestracje oraz odpowiedzi idempotentne przezywaja restart rdzenia.
-- Osobne tabele (cp_*): status szkicu (draft/pending_approval/approved) rozni sie od agents.status.
-- Domyslne uprawnienia app_rw: SELECT, INSERT (0540); UPDATE tylko kolumnowo, tam gdzie kod go potrzebuje.
CREATE TABLE cp_agents (
  id               uuid PRIMARY KEY,
  manifest_id      uuid NOT NULL REFERENCES agent_manifests (id),
  manifest_name    text NOT NULL,
  manifest_version integer NOT NULL CHECK (manifest_version >= 1),
  job_title        text NOT NULL,
  department       text,
  style            jsonb,
  status           text NOT NULL CHECK (status IN ('draft', 'pending_approval', 'approved')),
  created_by       text NOT NULL,
  created_at       timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE cp_proposals (
  id           uuid PRIMARY KEY,
  kind         text NOT NULL CHECK (kind IN ('manifest_register', 'agent_create', 'process_start', 'agent_activation')),
  payload      jsonb NOT NULL,
  status       text NOT NULL CHECK (status IN ('pending_approval', 'approved', 'rejected')),
  requested_by jsonb NOT NULL,
  decided_by   text,
  created_at   timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE cp_idempotency (
  scope_key    text PRIMARY KEY,
  request_hash text NOT NULL,
  status       integer NOT NULL,
  body         jsonb,
  created_at   timestamptz NOT NULL DEFAULT now()
);

GRANT SELECT, INSERT ON cp_agents, cp_proposals, cp_idempotency TO app_rw;
REVOKE DELETE, TRUNCATE ON cp_agents, cp_proposals, cp_idempotency FROM app_rw;
GRANT UPDATE (status) ON cp_agents TO app_rw;
GRANT UPDATE (status, decided_by) ON cp_proposals TO app_rw;
