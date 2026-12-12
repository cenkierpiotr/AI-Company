-- M1-T06: rejestr skilli jako paczki semver z testami (review S5).
-- Skill bez aktualnego przeglądu (review_by) odmawia działania - fail closed w kodzie rejestru.
-- Manifest deklaruje tylko sufit max_autonomy z testów; poziomu efektywnego i eskalacji
-- (Slack itd.) w manifeście nie ma (ADR-0007, review W6).

CREATE TABLE skills (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name         text NOT NULL UNIQUE,
  version      text NOT NULL CHECK (version ~ '^[0-9]+\.[0-9]+\.[0-9]+$'),
  manifest     jsonb NOT NULL,
  max_autonomy smallint NOT NULL DEFAULT 1 CHECK (max_autonomy BETWEEN 1 AND 4),
  tests_ref    text NOT NULL,
  status       text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'active', 'retired')),
  installed_by uuid REFERENCES user_accounts(id),
  installed_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE skill_versions (
  skill_id    uuid NOT NULL REFERENCES skills(id) ON DELETE CASCADE,
  semver      text NOT NULL CHECK (semver ~ '^[0-9]+\.[0-9]+\.[0-9]+$'),
  hash        text NOT NULL,
  legal_basis text NOT NULL,
  -- Przegląd ważny do tej daty; po jej upływie rejestr odmawia działania (fail closed).
  review_by   timestamptz NOT NULL,
  owner       text NOT NULL,
  max_taint   text NOT NULL CHECK (max_taint IN ('trusted', 'internal', 'untrusted')),
  risk_class  text NOT NULL CHECK (risk_class IN ('low', 'medium', 'high', 'critical')),
  ci_status   text NOT NULL DEFAULT 'pending' CHECK (ci_status IN ('pending', 'green', 'red')),
  PRIMARY KEY (skill_id, semver)
);

-- Powiązanie manifestu agenta z wersjami skilli (skills.id, nie wiersze skill_versions).
ALTER TABLE agent_manifests ADD COLUMN skill_version_ids uuid[] NOT NULL DEFAULT '{}';
