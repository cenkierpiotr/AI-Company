-- OIC-T01: rejestr tozsamosci agentow-pracownikow i wersjonowanie profilu (ADR-0013).
-- Numeracja 0060: zakres 0043-0053 z planu zajety przez zadania M3.
-- Imie, nazwisko, mail i inne kontakty leza WYLACZNIE w pii_vault (bytea); tutaj tylko referencje.
-- Profil jest wersjonowany: wersja rosnaca bez luk, dokladnie jedna aktywna, wersje niezmienne.

CREATE TABLE agent_identities (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  agent_id       uuid NOT NULL UNIQUE REFERENCES agent_worker_profiles (agent_id),
  subject_id     uuid NOT NULL UNIQUE REFERENCES data_subjects (id),
  first_name_ref uuid NOT NULL REFERENCES pii_vault (id),
  last_name_ref  uuid NOT NULL REFERENCES pii_vault (id),
  email_ref      uuid NOT NULL REFERENCES pii_vault (id),
  contacts_ref   uuid REFERENCES pii_vault (id),
  created_at     timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE agent_profile_versions (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  identity_id uuid NOT NULL REFERENCES agent_identities (id),
  version     integer NOT NULL CHECK (version >= 1),
  is_active   boolean NOT NULL DEFAULT true,
  -- stanowisko: nazwa funkcji, nie dane osoby
  job_title   text NOT NULL CHECK (length(job_title) BETWEEN 1 AND 120),
  created_by  uuid,
  created_at  timestamptz NOT NULL DEFAULT now(),
  UNIQUE (identity_id, version)
);
CREATE INDEX agent_profile_versions_identity_idx ON agent_profile_versions (identity_id, version);
-- Dokladnie jedna aktywna wersja na tozsamosc.
CREATE UNIQUE INDEX agent_profile_versions_one_active
  ON agent_profile_versions (identity_id) WHERE is_active;

-- Wersja = poprzednia + 1 (bez luk i duplikatow, rowniez przy zapisie wspolbieznym po blokadzie wiersza tozsamosci).
CREATE FUNCTION agent_profile_version_next() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  expected integer;
BEGIN
  SELECT COALESCE(MAX(version), 0) + 1 INTO expected FROM agent_profile_versions WHERE identity_id = NEW.identity_id;
  IF NEW.version <> expected THEN
    RAISE EXCEPTION 'agent_profile_version_next: oczekiwana wersja %, podano %', expected, NEW.version
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END
$$;
CREATE TRIGGER agent_profile_versions_next
  BEFORE INSERT ON agent_profile_versions
  FOR EACH ROW EXECUTE FUNCTION agent_profile_version_next();

-- Niezmiennosc: po zapisie zmienia sie wylacznie is_active (true -> false).
CREATE FUNCTION agent_profile_version_immutable() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.id <> OLD.id OR NEW.identity_id <> OLD.identity_id OR NEW.version <> OLD.version
     OR NEW.job_title <> OLD.job_title OR NEW.created_by IS DISTINCT FROM OLD.created_by
     OR NEW.created_at <> OLD.created_at OR (NEW.is_active AND NOT OLD.is_active) THEN
    RAISE EXCEPTION 'agent_profile_version_immutable: wersja % jest niezmienna', OLD.version
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END
$$;
CREATE TRIGGER agent_profile_versions_immutable
  BEFORE UPDATE ON agent_profile_versions
  FOR EACH ROW EXECUTE FUNCTION agent_profile_version_immutable();

REVOKE DELETE, TRUNCATE ON agent_profile_versions FROM app_rw;
REVOKE UPDATE ON agent_profile_versions FROM app_rw;
GRANT UPDATE (is_active) ON agent_profile_versions TO app_rw;
REVOKE DELETE, TRUNCATE ON agent_identities FROM app_rw;
