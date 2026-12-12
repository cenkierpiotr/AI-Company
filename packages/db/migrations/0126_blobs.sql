-- M5-T01: rejestr blobow (BlobStore na MinIO). Tresc plikow lezy w magazynie obiektowym w postaci szyfrogramu
-- (DEK per blob albo klucz osoby z subject_keys), tu tylko metadane: klucz, suma SHA-256 jawnej tresci, retencja, legal hold.
-- shredded: po crypto-shreddingu osoby wiersz zostaje (dowod istnienia i retencji), a tresc jest nieodwracalnie nieczytelna.

CREATE TABLE blobs (
  key              text PRIMARY KEY CHECK (key ~ '^[A-Za-z0-9_./:=-]{1,512}$'),
  sha256           text NOT NULL CHECK (sha256 ~ '^[0-9a-f]{64}$'),
  size             bigint NOT NULL CHECK (size >= 0),
  retention_until  timestamptz,
  legal_hold       boolean NOT NULL DEFAULT false,
  subject_id       uuid REFERENCES data_subjects (id),
  shredded         boolean NOT NULL DEFAULT false,
  created_at       timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX blobs_subject_idx ON blobs (subject_id) WHERE subject_id IS NOT NULL;

-- Usuniecie wiersza jest dozwolone dopiero po retencji i bez legal hold (spojnie z BlobStore.delete).
CREATE FUNCTION blobs_delete_guard() RETURNS trigger
  LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.legal_hold THEN
    RAISE EXCEPTION 'RETENTION_LOCKED: blob % ma legal hold. Zdejmij legal hold po decyzji prawnej.', OLD.key
      USING ERRCODE = 'check_violation';
  END IF;
  IF OLD.retention_until IS NOT NULL AND now() < OLD.retention_until THEN
    RAISE EXCEPTION 'RETENTION_LOCKED: blob % objety retencja do %. Poczekaj lub uzyj crypto-shreddingu.', OLD.key, OLD.retention_until
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN OLD;
END $$;

CREATE TRIGGER blobs_delete_guard_row BEFORE DELETE ON blobs
  FOR EACH ROW EXECUTE FUNCTION blobs_delete_guard();

GRANT SELECT, INSERT, DELETE ON blobs TO app_rw;
GRANT UPDATE (legal_hold, shredded) ON blobs TO app_rw;
