-- 0003_privacy: PII vault, klucze podmiotów danych i rejestr podmiotów (M0-T08, ADR-0003)
-- Dane osobowe leżą wyłącznie w pii_vault.ciphertext (bytea), zaszyfrowane DEK podmiotu.
-- Żadna inna tabela nie ma kolumn tekstowych z PII (test schema-no-pii).

CREATE TABLE data_subjects (
  id         uuid PRIMARY KEY,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE subject_keys (
  subject_id   uuid PRIMARY KEY REFERENCES data_subjects (id),
  key_id       uuid NOT NULL UNIQUE,
  kek_id       text NOT NULL,
  -- nonce(12) | ciphertext(32) | tag(16); NULL po zniszczeniu (crypto-shredding)
  wrapped_key  bytea,
  destroyed_at timestamptz,
  created_at   timestamptz NOT NULL DEFAULT now(),
  UNIQUE (subject_id, key_id),
  CHECK ((wrapped_key IS NULL) = (destroyed_at IS NOT NULL))
);

CREATE TABLE pii_vault (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  subject_id uuid NOT NULL,
  key_id     uuid NOT NULL,
  -- nazwa pola (np. email), nigdy wartość
  field      text NOT NULL,
  ciphertext bytea NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (subject_id, key_id) REFERENCES subject_keys (subject_id, key_id)
);
CREATE INDEX pii_vault_subject_idx ON pii_vault (subject_id);

-- Wpis o zniszczeniu klucza; po odtworzeniu z kopii shred_log jest ponownie stosowany (ADR-0003).
CREATE TABLE shred_log (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  subject_id   uuid NOT NULL,
  key_id       uuid NOT NULL,
  destroyed_at timestamptz NOT NULL,
  UNIQUE (subject_id, key_id)
);

ALTER TABLE people
  ADD CONSTRAINT people_display_name_ref_fkey
  FOREIGN KEY (display_name_ref) REFERENCES pii_vault (id);

GRANT SELECT, INSERT, UPDATE ON data_subjects, subject_keys, pii_vault TO app_rw;
GRANT SELECT, INSERT ON shred_log TO app_rw;
