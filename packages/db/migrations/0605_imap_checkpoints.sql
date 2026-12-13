-- ADR-0029: checkpoint odbioru poczty IMAP (UIDVALIDITY + ostatni UID) per skrzynka.
-- Bez tresci maili i danych osobowych.
CREATE TABLE imap_checkpoints (
  account_id   text PRIMARY KEY CHECK (length(account_id) BETWEEN 1 AND 120),
  uid_validity text NOT NULL,
  last_uid     bigint NOT NULL CHECK (last_uid >= 0),
  updated_at   timestamptz NOT NULL DEFAULT now()
);

-- Checkpoint jest aktualizowany (upsert); app_rw dostaje tylko SELECT, INSERT i UPDATE wskazanych kolumn (bez DELETE).
GRANT SELECT, INSERT ON imap_checkpoints TO app_rw;
GRANT UPDATE (uid_validity, last_uid, updated_at) ON imap_checkpoints TO app_rw;
