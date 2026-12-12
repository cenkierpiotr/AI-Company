-- M5-T03: Lean SOP. Procedury jako wersjonowane dane powiazane z procesami (bez tabeli sops).
-- Bez PII: kroki (jsonb) zawieraja wylacznie identyfikatory osob (uuid) i opisy techniczne.
-- process_id bez FK (tabela procesow nie istnieje w main); iso_clause_refs opcjonalne.

CREATE TABLE procedures (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  process_id         uuid,
  title              text NOT NULL CHECK (length(title) BETWEEN 1 AND 300),
  owner_person_id    uuid NOT NULL REFERENCES people (id),
  status             text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'in_review', 'published', 'retired')),
  current_version_id uuid,
  iso_clause_refs    text[],
  created_at         timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX procedures_status_idx ON procedures (status, created_at DESC);
CREATE INDEX procedures_owner_idx ON procedures (owner_person_id);

CREATE TABLE procedure_versions (
  id                    uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  procedure_id          uuid NOT NULL REFERENCES procedures (id),
  version_num           integer NOT NULL CHECK (version_num >= 1),
  steps                 jsonb NOT NULL CHECK (jsonb_typeof(steps) = 'array' AND jsonb_array_length(steps) >= 1),
  created_by_actor      text NOT NULL CHECK (created_by_actor ~ '^[A-Za-z0-9_.:-]{1,120}$'),
  approved_by_person_id uuid REFERENCES people (id),
  approved_at           timestamptz,
  created_at            timestamptz NOT NULL DEFAULT now(),
  UNIQUE (procedure_id, version_num),
  CONSTRAINT procedure_versions_approval_pair CHECK ((approved_by_person_id IS NULL) = (approved_at IS NULL))
);

ALTER TABLE procedures
  ADD CONSTRAINT procedures_current_version_fk FOREIGN KEY (current_version_id) REFERENCES procedure_versions (id) DEFERRABLE INITIALLY DEFERRED;

-- Wersja niemutowalna: UPDATE i DELETE zabronione; zmiana procedury = nowa wersja. Zatwierdza tylko czlowiek.
CREATE FUNCTION procedure_versions_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP <> 'INSERT' THEN
    RAISE EXCEPTION 'procedure_versions jest niemutowalne (zmiana tworzy nowa wersje)';
  END IF;
  IF NEW.approved_by_person_id IS NOT NULL
     AND NOT EXISTS (SELECT 1 FROM people WHERE id = NEW.approved_by_person_id AND kind = 'human') THEN
    RAISE EXCEPTION 'procedure_versions: zatwierdzic moze wylacznie czlowiek';
  END IF;
  RETURN NEW;
END
$$;
CREATE TRIGGER procedure_versions_guard_ins BEFORE INSERT ON procedure_versions
  FOR EACH ROW EXECUTE FUNCTION procedure_versions_guard();
CREATE TRIGGER procedure_versions_guard_upd BEFORE UPDATE OR DELETE ON procedure_versions
  FOR EACH ROW EXECUTE FUNCTION procedure_versions_guard();

GRANT SELECT, INSERT ON procedures TO app_rw;
GRANT UPDATE (title, status, current_version_id, iso_clause_refs) ON procedures TO app_rw;
GRANT SELECT, INSERT ON procedure_versions TO app_rw;
REVOKE UPDATE, DELETE ON procedure_versions FROM app_rw;
