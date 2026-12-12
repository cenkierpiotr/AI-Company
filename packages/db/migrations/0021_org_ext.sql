-- 0021_org_ext: rozszerzenie modelu organizacyjnego (M2-T01).
-- Tabele org_units, positions, people i trigger forbid_agent_manager_for_human istnieją z 0002_org.
-- Tu: przypisania do stanowisk, profile agentów jako pracowników, odrzucanie cykli w hierarchii.
-- Dane osobowe nigdy tutaj: osoba to wyłącznie id, nazwa wyświetlana żyje w pii_vault (display_name_ref).

CREATE TABLE position_assignments (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  person_id   uuid NOT NULL REFERENCES people (id),
  position_id uuid NOT NULL REFERENCES positions (id),
  from_date   date NOT NULL,
  to_date     date,
  created_at  timestamptz NOT NULL DEFAULT now(),
  CHECK (to_date IS NULL OR to_date >= from_date)
);
CREATE INDEX position_assignments_person_idx ON position_assignments (person_id);
CREATE INDEX position_assignments_position_idx ON position_assignments (position_id);

-- Agent jako pracownik: profil z odwołaniem do akredytacji (tabela akredytacji dochodzi w M2-T03).
CREATE TABLE agent_worker_profiles (
  agent_id          uuid PRIMARY KEY,
  person_kind       text NOT NULL DEFAULT 'agent' CHECK (person_kind = 'agent'),
  accreditation_ref text,
  created_at        timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (agent_id, person_kind) REFERENCES people (id, kind)
);

CREATE INDEX org_units_parent_idx ON org_units (parent_id);

-- Cykl w hierarchii przełożonych: nowy manager_id nie może mieć NEW.id w swoim łańcuchu przełożonych.
CREATE FUNCTION forbid_people_manager_cycle() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.manager_id IS NOT NULL AND EXISTS (
    WITH RECURSIVE chain(id) AS (
      SELECT NEW.manager_id
      UNION
      SELECT p.manager_id FROM people p JOIN chain c ON p.id = c.id WHERE p.manager_id IS NOT NULL
    )
    SELECT 1 FROM chain WHERE id = NEW.id
  ) THEN
    RAISE EXCEPTION 'forbid_people_manager_cycle: cykl w hierarchii przełożonych (%)', NEW.id
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END
$$;

CREATE TRIGGER people_forbid_manager_cycle
  BEFORE INSERT OR UPDATE OF manager_id ON people
  FOR EACH ROW EXECUTE FUNCTION forbid_people_manager_cycle();

-- Cykl w drzewie jednostek organizacyjnych.
CREATE FUNCTION forbid_org_unit_cycle() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.parent_id IS NOT NULL AND EXISTS (
    WITH RECURSIVE chain(id) AS (
      SELECT NEW.parent_id
      UNION
      SELECT u.parent_id FROM org_units u JOIN chain c ON u.id = c.id WHERE u.parent_id IS NOT NULL
    )
    SELECT 1 FROM chain WHERE id = NEW.id
  ) THEN
    RAISE EXCEPTION 'forbid_org_unit_cycle: cykl w drzewie jednostek (%)', NEW.id
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END
$$;

CREATE TRIGGER org_units_forbid_cycle
  BEFORE INSERT OR UPDATE OF parent_id ON org_units
  FOR EACH ROW EXECUTE FUNCTION forbid_org_unit_cycle();
