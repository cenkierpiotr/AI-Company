-- M5-T02: obieg dokumentow i pism wg ISO 15489 (rejestr, wersje, workflow, korespondencja).
-- Bez PII w kolumnach tekstowych: tytul to opis techniczny, tresc pliku w BlobStore (file_path = klucz blobu).
-- Numeracja <typ>/<rok>/<numer> przez licznik (INSERT ... ON CONFLICT DO UPDATE) w transakcji wywolujacego:
-- rollback cofa takze licznik, wiec numery nie maja luk; po pomyslnym COMMIT numer jest unikalny i nieodwolalny.

CREATE TABLE document_number_counters (
  doc_type    text    NOT NULL CHECK (doc_type ~ '^[A-Z0-9_-]{1,16}$'),
  year        integer NOT NULL CHECK (year BETWEEN 2000 AND 2999),
  last_number integer NOT NULL DEFAULT 0 CHECK (last_number >= 0),
  PRIMARY KEY (doc_type, year)
);

CREATE TABLE documents (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  number             text NOT NULL UNIQUE CHECK (number ~ '^[A-Z0-9_-]{1,16}/[0-9]{4}/[0-9]{1,9}$'),
  doc_type           text NOT NULL CHECK (doc_type ~ '^[A-Z0-9_-]{1,16}$'),
  title              text NOT NULL CHECK (length(title) BETWEEN 1 AND 300),
  classification     text NOT NULL DEFAULT 'internal' CHECK (classification IN ('public', 'internal', 'confidential', 'restricted')),
  status             text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'in_review', 'approved', 'archived')),
  owner_person_id    uuid NOT NULL REFERENCES people (id),
  org_unit_id        uuid REFERENCES org_units (id),
  current_version_id uuid,
  retention_class    text NOT NULL CHECK (retention_class ~ '^[A-Za-z0-9_.-]{1,40}$'),
  created_at         timestamptz NOT NULL DEFAULT now(),
  updated_at         timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX documents_status_idx ON documents (status, created_at DESC);
CREATE INDEX documents_owner_idx ON documents (owner_person_id);

CREATE TABLE document_versions (
  id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  document_id         uuid NOT NULL REFERENCES documents (id),
  version_num         integer NOT NULL CHECK (version_num >= 1),
  file_path           text NOT NULL CHECK (length(file_path) BETWEEN 1 AND 500),
  checksum_sha256     text NOT NULL CHECK (checksum_sha256 ~ '^[0-9a-f]{64}$'),
  signed_by_person_id uuid REFERENCES people (id),
  signature_blob_key  text CHECK (signature_blob_key IS NULL OR length(signature_blob_key) BETWEEN 1 AND 500),
  created_by_actor    text NOT NULL CHECK (created_by_actor ~ '^[A-Za-z0-9_.:-]{1,120}$'),
  created_at          timestamptz NOT NULL DEFAULT now(),
  UNIQUE (document_id, version_num),
  CONSTRAINT document_versions_signature_pair CHECK ((signed_by_person_id IS NULL) = (signature_blob_key IS NULL))
);

ALTER TABLE documents
  ADD CONSTRAINT documents_current_version_fk FOREIGN KEY (current_version_id) REFERENCES document_versions (id) DEFERRABLE INITIALLY DEFERRED;

-- Wersje tylko do dopisywania: DELETE zabroniony, UPDATE dozwolony wylacznie jako jednorazowe wypelnienie
-- pary (signed_by_person_id, signature_blob_key) z NULL; pozostale kolumny sa niezmienne.
CREATE FUNCTION document_versions_append_only() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'document_versions jest tylko do dopisywania (DELETE zabronione)';
  END IF;
  IF OLD.signed_by_person_id IS NOT NULL OR OLD.signature_blob_key IS NOT NULL THEN
    RAISE EXCEPTION 'document_versions: podpis juz zlozony, wersja jest niezmienna';
  END IF;
  IF NEW.id IS DISTINCT FROM OLD.id OR NEW.document_id IS DISTINCT FROM OLD.document_id
     OR NEW.version_num IS DISTINCT FROM OLD.version_num OR NEW.file_path IS DISTINCT FROM OLD.file_path
     OR NEW.checksum_sha256 IS DISTINCT FROM OLD.checksum_sha256 OR NEW.created_by_actor IS DISTINCT FROM OLD.created_by_actor
     OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
    RAISE EXCEPTION 'document_versions jest tylko do dopisywania (UPDATE ograniczony do podpisu)';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM people WHERE id = NEW.signed_by_person_id AND kind = 'human') THEN
    RAISE EXCEPTION 'document_versions: podpisac moze wylacznie czlowiek';
  END IF;
  RETURN NEW;
END
$$;
CREATE TRIGGER document_versions_append_only_upd BEFORE UPDATE ON document_versions
  FOR EACH ROW EXECUTE FUNCTION document_versions_append_only();
CREATE TRIGGER document_versions_append_only_del BEFORE DELETE ON document_versions
  FOR EACH ROW EXECUTE FUNCTION document_versions_append_only();

CREATE TABLE document_workflows (
  id                   uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  document_id          uuid NOT NULL REFERENCES documents (id),
  step_no              integer NOT NULL CHECK (step_no >= 1),
  required_role        text NOT NULL CHECK (required_role ~ '^[A-Za-z0-9_.-]{1,60}$'),
  is_accountable       boolean NOT NULL DEFAULT false,
  status               text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected')),
  decided_by_person_id uuid REFERENCES people (id),
  decided_at           timestamptz,
  comment              text CHECK (comment IS NULL OR length(comment) <= 1000),
  UNIQUE (document_id, step_no),
  -- Decyzja zawsze ma czlowieka i czas; krok oczekujacy nie ma decydenta.
  CONSTRAINT document_workflows_decision_complete CHECK (
    (status = 'pending' AND decided_by_person_id IS NULL AND decided_at IS NULL)
    OR (status <> 'pending' AND decided_by_person_id IS NOT NULL AND decided_at IS NOT NULL)
  )
);
-- Dokladnie jeden Accountable na dokument.
CREATE UNIQUE INDEX document_workflows_one_accountable_idx ON document_workflows (document_id) WHERE is_accountable;

-- Zatwierdzac moga wylacznie osoby (people.kind = 'human'), nigdy agent.
CREATE FUNCTION document_workflows_human_decider() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.decided_by_person_id IS NOT NULL
     AND NOT EXISTS (SELECT 1 FROM people WHERE id = NEW.decided_by_person_id AND kind = 'human') THEN
    RAISE EXCEPTION 'document_workflows: decyzje podejmuje wylacznie czlowiek';
  END IF;
  RETURN NEW;
END
$$;
CREATE TRIGGER document_workflows_human_decider_trg BEFORE INSERT OR UPDATE ON document_workflows
  FOR EACH ROW EXECUTE FUNCTION document_workflows_human_decider();

CREATE TABLE correspondence_register (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  direction          text NOT NULL CHECK (direction IN ('in', 'out')),
  document_id        uuid NOT NULL REFERENCES documents (id),
  counterparty_ref   text NOT NULL CHECK (counterparty_ref ~ '^[A-Za-z0-9_.:-]{1,120}$'),
  received_or_sent_at timestamptz NOT NULL,
  number             text NOT NULL UNIQUE CHECK (number ~ '^[A-Z0-9_-]{1,16}/[0-9]{4}/[0-9]{1,9}$'),
  created_at         timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX correspondence_register_doc_idx ON correspondence_register (document_id);

-- Uprawnienia: documents/workflows/counters CRUD wg domyslnych uprawnien 0000, wersje i rejestr bez DELETE.
REVOKE DELETE ON document_versions, correspondence_register, documents FROM app_rw;
REVOKE UPDATE ON document_versions, correspondence_register FROM app_rw;
GRANT SELECT, INSERT ON document_versions, correspondence_register TO app_rw;
GRANT UPDATE (signed_by_person_id, signature_blob_key) ON document_versions TO app_rw;
