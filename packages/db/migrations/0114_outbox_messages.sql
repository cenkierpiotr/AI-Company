-- M4-T03: kolejka wychodzaca e-mail (jedyna realna akcja zewnetrzna etapu M4).
-- contact_ref to referencja kontaktu (uuid albo hash), nigdy adres jawny; idempotencja po kluczu.
-- Statusy: draft (szkic przed zatwierdzeniem), approved (do wyslania), held (wstrzymana:
-- cisza nocna, limit, kill-switch, odroczenie bramki), sent, failed (blad trwaly).

CREATE TABLE outbox_messages (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  contact_ref      text NOT NULL CHECK (contact_ref ~ '^[A-Za-z0-9_.:-]{1,120}$'),
  idempotency_key  text NOT NULL CHECK (idempotency_key ~ '^[A-Za-z0-9_.:/-]{1,200}$'),
  status           text NOT NULL DEFAULT 'draft'
                     CHECK (status IN ('draft', 'approved', 'held', 'sent', 'failed')),
  created_at       timestamptz NOT NULL DEFAULT now(),
  sent_at          timestamptz,
  -- Wyslana wiadomosc ma zawsze znacznik czasu, niewyslana nigdy (idempotencja po kluczu tego pilnuje).
  CONSTRAINT outbox_messages_sent_at_matches_status CHECK ((status = 'sent') = (sent_at IS NOT NULL))
);

-- Ponowienie tego samego klucza nie dubluje wiadomosci ani wysylki.
CREATE UNIQUE INDEX outbox_messages_idempotency_uq ON outbox_messages (idempotency_key);
-- Kolejka do wyslania po wschodzie dnia: zatwierdzone i wstrzymane, w kolejnosci utworzenia.
CREATE INDEX outbox_messages_pending_idx ON outbox_messages (created_at)
  WHERE status IN ('approved', 'held');

GRANT SELECT, INSERT ON outbox_messages TO app_rw;
GRANT UPDATE (status, sent_at) ON outbox_messages TO app_rw;
