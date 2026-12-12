-- OIC-T04: ksiazka adresowa firmy (ludzie, agenci, skrzynki) z widocznoscia wg roli (ADR-0013).
-- Imie, nazwisko, mail i telefon leza WYLACZNIE w pii_vault (bytea); tutaj tylko referencje *_ref.
-- photo_ref to opcjonalna referencja (bez FK), zdjecie podlacza OIC-T03.
-- min_role: minimalna rola widzaca kontakt; 'viewer' jest wykluczony, wiec kontakt nigdy nie jest dla roli bez uprawnien.

CREATE TABLE address_book_contacts (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  kind           text NOT NULL CHECK (kind IN ('human', 'agent', 'mailbox')),
  agent_id       uuid REFERENCES agent_worker_profiles (agent_id),
  subject_id     uuid NOT NULL UNIQUE REFERENCES data_subjects (id),
  first_name_ref uuid NOT NULL REFERENCES pii_vault (id),
  last_name_ref  uuid NOT NULL REFERENCES pii_vault (id),
  email_ref      uuid REFERENCES pii_vault (id),
  phone_ref      uuid REFERENCES pii_vault (id),
  photo_ref      uuid,
  -- stanowisko i dzial: nazwy funkcji, nie dane osoby
  job_title      text CHECK (job_title IS NULL OR length(job_title) BETWEEN 1 AND 120),
  department     text CHECK (department IS NULL OR length(department) BETWEEN 1 AND 120),
  min_role       text NOT NULL DEFAULT 'approver' CHECK (min_role IN ('approver', 'compliance', 'admin')),
  archived_at    timestamptz,
  created_at     timestamptz NOT NULL DEFAULT now(),
  CHECK (kind <> 'agent' OR agent_id IS NOT NULL)
);
CREATE INDEX address_book_contacts_kind_idx ON address_book_contacts (kind) WHERE archived_at IS NULL;
CREATE UNIQUE INDEX address_book_contacts_agent_uniq ON address_book_contacts (agent_id) WHERE agent_id IS NOT NULL AND archived_at IS NULL;

-- Brak kasowania (archiwizacja przez archived_at, krypto-kasowanie przez pii_vault).
REVOKE DELETE, TRUNCATE ON address_book_contacts FROM app_rw;
