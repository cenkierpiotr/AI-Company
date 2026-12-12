-- M6-T03: wysylka faktur do KSeF w trybie execute. Rejestr wysylek z UPO w BlobStore (klucz + suma SHA-256).
-- Korekta to osobna faktura powiazana z oryginalem (corrects_id), oryginal nigdy nie jest podmieniany.

CREATE TABLE ksef_submissions (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  invoice_id      uuid NOT NULL,
  kind            text NOT NULL DEFAULT 'invoice' CHECK (kind IN ('invoice', 'correction')),
  corrects_id     uuid REFERENCES ksef_submissions (id),
  ksef_number     text CHECK (ksef_number IS NULL OR length(ksef_number) BETWEEN 5 AND 64),
  upo_blob_key    text CHECK (upo_blob_key IS NULL OR length(upo_blob_key) BETWEEN 1 AND 256),
  upo_sha256      text CHECK (upo_sha256 IS NULL OR upo_sha256 ~ '^[0-9a-f]{64}$'),
  status          text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'sent', 'accepted', 'rejected', 'failed')),
  idempotency_key text NOT NULL CHECK (idempotency_key ~ '^[0-9a-f]{64}$'),
  approved_by     uuid NOT NULL,
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now(),
  CHECK ((kind = 'correction') = (corrects_id IS NOT NULL)),
  CHECK (status <> 'accepted' OR (ksef_number IS NOT NULL AND upo_blob_key IS NOT NULL AND upo_sha256 IS NOT NULL))
);
CREATE UNIQUE INDEX ksef_submissions_idem_uq ON ksef_submissions (idempotency_key);
CREATE INDEX ksef_submissions_invoice_idx ON ksef_submissions (invoice_id, created_at DESC);

GRANT SELECT, INSERT ON ksef_submissions TO app_rw;
-- Zmienia sie tylko wynik wysylki; powiazania, klucz idempotencji i zatwierdzajacy sa niezmienne.
GRANT UPDATE (ksef_number, upo_blob_key, upo_sha256, status, updated_at) ON ksef_submissions TO app_rw;
