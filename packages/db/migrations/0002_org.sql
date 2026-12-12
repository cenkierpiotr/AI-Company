-- 0002_org: bazowy model organizacyjny, jeden model ludzi i agentów (M0-T06)
-- Bez tenant_id i RLS (instancja single-tenant). Dane osobowe nie leżą tutaj:
-- display_name_ref to referencja do pii_vault (FK dodaje M0-T08, migracja 0003).

CREATE TABLE org_units (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  parent_id  uuid REFERENCES org_units (id),
  name       text NOT NULL,
  code       text NOT NULL UNIQUE,
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK (parent_id IS NULL OR parent_id <> id)
);

CREATE TABLE positions (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_unit_id uuid NOT NULL REFERENCES org_units (id),
  title       text NOT NULL,
  description text,
  level       integer NOT NULL DEFAULT 0 CHECK (level >= 0),
  created_at  timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE people (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  kind             text NOT NULL CHECK (kind IN ('human', 'agent')),
  display_name_ref uuid,
  org_unit_id      uuid REFERENCES org_units (id),
  position_id      uuid REFERENCES positions (id),
  manager_id       uuid REFERENCES people (id),
  is_active        boolean NOT NULL DEFAULT true,
  created_at       timestamptz NOT NULL DEFAULT now(),
  UNIQUE (id, kind),
  CHECK (manager_id IS NULL OR manager_id <> id)
);
CREATE INDEX people_manager_idx ON people (manager_id);
CREATE INDEX people_org_unit_idx ON people (org_unit_id);

-- Przełożony człowieka nigdy nie jest agentem (10A.1 designu).
CREATE FUNCTION forbid_agent_manager_for_human() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  mgr_kind text;
BEGIN
  IF NEW.kind = 'human' AND NEW.manager_id IS NOT NULL THEN
    SELECT kind INTO mgr_kind FROM people WHERE id = NEW.manager_id;
    IF mgr_kind = 'agent' THEN
      RAISE EXCEPTION 'forbid_agent_manager_for_human: przełożonym człowieka nie może być agent (%)', NEW.manager_id
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  RETURN NEW;
END
$$;

CREATE TRIGGER people_forbid_agent_manager_for_human
  BEFORE INSERT OR UPDATE OF kind, manager_id ON people
  FOR EACH ROW EXECUTE FUNCTION forbid_agent_manager_for_human();

-- Zmiana rodzaju osoby, która jest przełożonym człowieka, nie może obejść zakazu.
CREATE FUNCTION forbid_manager_becoming_agent() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.kind = 'agent' AND OLD.kind <> 'agent'
     AND EXISTS (SELECT 1 FROM people WHERE manager_id = NEW.id AND kind = 'human') THEN
    RAISE EXCEPTION 'forbid_agent_manager_for_human: osoba % jest przełożonym człowieka, nie może zostać agentem', NEW.id
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END
$$;

CREATE TRIGGER people_forbid_manager_becoming_agent
  BEFORE UPDATE OF kind ON people
  FOR EACH ROW EXECUTE FUNCTION forbid_manager_becoming_agent();

CREATE TABLE user_accounts (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  person_id  uuid NOT NULL UNIQUE,
  person_kind text NOT NULL DEFAULT 'human' CHECK (person_kind = 'human'),
  login      text NOT NULL UNIQUE,
  role       text NOT NULL CHECK (role IN ('admin', 'approver', 'viewer')),
  is_active  boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (person_id, person_kind) REFERENCES people (id, kind)
);

CREATE TABLE agent_manifests (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name         text NOT NULL,
  version      integer NOT NULL CHECK (version >= 1),
  spec_yaml    text NOT NULL,
  hash         text NOT NULL,
  max_autonomy integer NOT NULL DEFAULT 1 CHECK (max_autonomy BETWEEN 1 AND 4),
  created_at   timestamptz NOT NULL DEFAULT now(),
  UNIQUE (name, version)
);

CREATE TABLE agents (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  person_id   uuid NOT NULL UNIQUE,
  person_kind text NOT NULL DEFAULT 'agent' CHECK (person_kind = 'agent'),
  manifest_id uuid NOT NULL REFERENCES agent_manifests (id),
  org_unit_id uuid REFERENCES org_units (id),
  status      text NOT NULL DEFAULT 'inactive' CHECK (status IN ('inactive', 'active', 'suspended')),
  created_at  timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (person_id, person_kind) REFERENCES people (id, kind)
);
