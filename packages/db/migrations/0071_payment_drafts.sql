-- M3-T08: szkice platnosci (tryb draft, bez wykonania) i kompensacja przez anulowanie.
-- Nie istnieje sciezka wysylki do banku: tabela trzyma wylacznie szkic. IBAN jako hash i referencja do pii_vault
-- (numer rachunku moze nalezec do osoby fizycznej), nigdy jawnie. Kwoty w groszach (PLN).
-- Wariant MPP: kwota netto na rachunek kontrahenta (amount_minor), VAT na jego rachunek VAT (vat_minor).

CREATE TABLE payment_drafts (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  invoice_id         uuid NOT NULL REFERENCES invoices (id),
  variant            text NOT NULL DEFAULT 'standard' CHECK (variant IN ('standard', 'mpp')),
  gross_minor        bigint NOT NULL CHECK (gross_minor > 0),
  amount_minor       bigint NOT NULL CHECK (amount_minor > 0),
  vat_minor          bigint CHECK (vat_minor IS NULL OR vat_minor > 0),
  iban_hash          text NOT NULL CHECK (iban_hash ~ '^[0-9a-f]{64}$'),
  iban_ref           uuid,
  vat_iban_hash      text CHECK (vat_iban_hash IS NULL OR vat_iban_hash ~ '^[0-9a-f]{64}$'),
  status             text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'cancelled')),
  idempotency_key    text NOT NULL CHECK (idempotency_key ~ '^[0-9a-f]{64}$'),
  external_ref       text CHECK (external_ref IS NULL OR length(external_ref) BETWEEN 1 AND 128),
  created_by         uuid NOT NULL,
  created_at         timestamptz NOT NULL DEFAULT now(),
  compensated_by     uuid,
  cancelled_at       timestamptz,
  cancel_reason_code text CHECK (cancel_reason_code IS NULL OR cancel_reason_code ~ '^[a-z0-9_]{1,64}$'),
  CHECK (amount_minor + COALESCE(vat_minor, 0) = gross_minor),
  CHECK ((variant = 'mpp') = (vat_minor IS NOT NULL AND vat_iban_hash IS NOT NULL)),
  CHECK ((status = 'cancelled') = (cancelled_at IS NOT NULL AND compensated_by IS NOT NULL AND cancel_reason_code IS NOT NULL))
);

-- Jeden aktywny szkic na fakture; anulowanie zwalnia blokade (nowy szkic dozwolony).
CREATE UNIQUE INDEX payment_drafts_active_invoice_uq ON payment_drafts (invoice_id) WHERE status <> 'cancelled';
CREATE UNIQUE INDEX payment_drafts_active_idem_uq ON payment_drafts (idempotency_key) WHERE status <> 'cancelled';
CREATE INDEX payment_drafts_invoice_idx ON payment_drafts (invoice_id, created_at DESC);

GRANT SELECT, INSERT ON payment_drafts TO app_rw;
-- Jedyna zmiana wiersza: anulowanie (kompensacja). Kwoty, rachunek i faktura sa niezmienne.
GRANT UPDATE (status, compensated_by, cancelled_at, cancel_reason_code) ON payment_drafts TO app_rw;
