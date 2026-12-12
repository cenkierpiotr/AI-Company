-- M2-T03: akredytacje agentow (agent bez aktywnej akredytacji nie dziala).
-- Numer 0023 przydzielony zadaniu (plan: 0203). Awans autonomii nadal tylko przez admin-set.

CREATE TABLE agent_accreditations (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  agent_id     uuid NOT NULL REFERENCES agents(id),
  skill_id     uuid NOT NULL REFERENCES skills(id),
  accredited_by uuid NOT NULL REFERENCES user_accounts(id),
  accredited_at timestamptz NOT NULL DEFAULT now(),
  status       text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'suspended')),
  suspended_at timestamptz,
  CONSTRAINT agent_accreditations_suspended_at CHECK (status = 'active' OR suspended_at IS NOT NULL),
  UNIQUE (agent_id, skill_id)
);

CREATE INDEX agent_accreditations_agent_idx ON agent_accreditations (agent_id) WHERE status = 'active';

GRANT SELECT, INSERT, UPDATE ON agent_accreditations TO app_rw;
