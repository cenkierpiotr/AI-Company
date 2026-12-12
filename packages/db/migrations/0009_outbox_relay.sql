-- 0009_outbox_relay: stan ponowień i martwych wiadomości outboxa (M0-T12)
-- Zmiana tabeli z 0001 (T05) jako nowa migracja zgodnie z regułą rejestru.
-- last_error to jsonb ({"name": "<klasa błędu>"}), bez treści komunikatów (mogłyby zawierać PII).
ALTER TABLE outbox
  ADD COLUMN next_attempt_at timestamptz NOT NULL DEFAULT now(),
  ADD COLUMN dead_at timestamptz,
  ADD COLUMN last_error jsonb;

-- Kolejka relaya: tylko rekordy niepublikowane i niemartwe, w kolejności tworzenia.
CREATE INDEX outbox_relay_due_idx ON outbox (next_attempt_at, created_at)
  WHERE published_at IS NULL AND dead_at IS NULL;
