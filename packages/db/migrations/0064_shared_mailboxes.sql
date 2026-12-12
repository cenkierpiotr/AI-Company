-- OIC-T05: skrzynki grupowe i funkcyjne z czlonkostwem i poziomami dostepu (ADR-0013).
-- Adres skrzynki to kod techniczny (nie dane osoby); osoby wylacznie po id z people.
-- Skrzynka funkcyjna jest przypieta do stanowiska (positions): uprawnienia dziedziczy z roli.
-- Zarchiwizowana skrzynka nie przyjmuje nowych przypisan (trigger), wpisy sa trwale (brak DELETE).

CREATE TABLE shared_mailboxes (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  -- kod techniczny, np. faktury, hr.rekrutacja
  code        text NOT NULL UNIQUE CHECK (code ~ '^[a-z0-9][a-z0-9._-]{1,62}[a-z0-9]$'),
  -- nazwa wyswietlana skrzynki (nazwa funkcji/dzialu, nie osoby)
  name        text NOT NULL CHECK (length(name) BETWEEN 1 AND 120),
  kind        text NOT NULL CHECK (kind IN ('group', 'functional')),
  position_id uuid REFERENCES positions (id),
  status      text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'archived')),
  archived_at timestamptz,
  created_by  uuid,
  created_at  timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT shared_mailboxes_kind_position CHECK (
    (kind = 'functional' AND position_id IS NOT NULL) OR (kind = 'group' AND position_id IS NULL)
  ),
  CONSTRAINT shared_mailboxes_archived_consistent CHECK (
    (status = 'archived') = (archived_at IS NOT NULL)
  )
);
CREATE INDEX shared_mailboxes_position_idx ON shared_mailboxes (position_id) WHERE position_id IS NOT NULL;

CREATE TABLE shared_mailbox_members (
  mailbox_id uuid NOT NULL REFERENCES shared_mailboxes (id),
  person_id  uuid NOT NULL REFERENCES people (id),
  -- read: odczyt, write: szkice i odpowiedzi, manage: zarzadzanie czlonkami (tylko czlowiek)
  access     text NOT NULL DEFAULT 'read' CHECK (access IN ('read', 'write', 'manage')),
  added_by   uuid,
  added_at   timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (mailbox_id, person_id)
);
CREATE INDEX shared_mailbox_members_person_idx ON shared_mailbox_members (person_id);

-- Nowe przypisanie do zarchiwizowanej skrzynki jest odrzucane; agent nie dostaje poziomu manage.
CREATE FUNCTION shared_mailbox_member_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  mb_status text;
  p_kind text;
BEGIN
  SELECT status INTO mb_status FROM shared_mailboxes WHERE id = NEW.mailbox_id;
  IF mb_status = 'archived' THEN
    RAISE EXCEPTION 'shared_mailbox_member_guard: skrzynka % jest zarchiwizowana', NEW.mailbox_id
      USING ERRCODE = 'check_violation';
  END IF;
  SELECT kind INTO p_kind FROM people WHERE id = NEW.person_id;
  IF p_kind = 'agent' AND NEW.access = 'manage' THEN
    RAISE EXCEPTION 'shared_mailbox_member_guard: agent nie moze zarzadzac skrzynka'
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END
$$;
CREATE TRIGGER shared_mailbox_members_guard
  BEFORE INSERT OR UPDATE ON shared_mailbox_members
  FOR EACH ROW EXECUTE FUNCTION shared_mailbox_member_guard();

-- Archiwizacja jest jednokierunkowa: bez reaktywacji.
CREATE FUNCTION shared_mailbox_archive_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.status = 'archived' AND NEW.status <> 'archived' THEN
    RAISE EXCEPTION 'shared_mailbox_archive_guard: archiwizacja skrzynki % jest nieodwracalna', OLD.id
      USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.code <> OLD.code OR NEW.kind <> OLD.kind OR NEW.position_id IS DISTINCT FROM OLD.position_id THEN
    RAISE EXCEPTION 'shared_mailbox_archive_guard: kod, rodzaj i stanowisko skrzynki sa niezmienne'
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END
$$;
CREATE TRIGGER shared_mailboxes_archive_guard
  BEFORE UPDATE ON shared_mailboxes
  FOR EACH ROW EXECUTE FUNCTION shared_mailbox_archive_guard();

GRANT SELECT, INSERT, UPDATE ON shared_mailboxes, shared_mailbox_members TO app_rw;
REVOKE DELETE, TRUNCATE ON shared_mailboxes FROM app_rw;
GRANT DELETE ON shared_mailbox_members TO app_rw;
