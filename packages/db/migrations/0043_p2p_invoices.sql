-- M3-T02: ingest faktur kosztowych (KSeF zrodlem prawdy, IMAP i PDF pomocniczo).
-- Kwoty w groszach (PLN). Korekty maja kwoty ujemne, dlatego CHECK-i znaku dotycza tylko kind <> 'correction'.
-- Rekord pomocniczy (imap/pdf) nie ma NIP ani daty z KSeF: counterparty_id i netto/VAT sa wtedy NULL,
-- status 'pending_aux', a pozniejszy odczyt z KSeF awansuje rekord (UPDATE ograniczony do kolumn promocji).

CREATE TABLE counterparties (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  nip               text UNIQUE CHECK (nip IS NULL OR nip ~ '^[0-9]{10}$'),
  nip_hash          text UNIQUE CHECK (nip_hash IS NULL OR nip_hash ~ '^[0-9a-f]{64}$'),
  name              text CHECK (name IS NULL OR length(name) BETWEEN 1 AND 300),
  country           text NOT NULL DEFAULT 'PL' CHECK (country ~ '^[A-Z]{2}$'),
  is_natural_person boolean NOT NULL DEFAULT false,
  whitelist_status  text NOT NULL DEFAULT 'unchecked' CHECK (whitelist_status IN ('unchecked', 'active', 'inactive', 'not_found')),
  vies_status       text NOT NULL DEFAULT 'unchecked' CHECK (vies_status IN ('unchecked', 'valid', 'invalid', 'not_applicable')),
  country_code      text NOT NULL DEFAULT 'PL' CHECK (country_code ~ '^[A-Z]{2}$'),
  status            text NOT NULL DEFAULT 'needs_attention' CHECK (status IN ('ok', 'blocked', 'needs_attention')),
  check_result      jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(check_result) = 'object'),
  checked_at        timestamptz,
  created_at        timestamptz NOT NULL DEFAULT now(),
  updated_at        timestamptz NOT NULL DEFAULT now(),
  CHECK (nip IS NOT NULL OR nip_hash IS NOT NULL)
);

CREATE TABLE invoices (
  id                   uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  ksef_number          text UNIQUE CHECK (ksef_number IS NULL OR length(ksef_number) BETWEEN 1 AND 64),
  dedup_key            text NOT NULL UNIQUE CHECK (dedup_key ~ '^[0-9a-f]{64}$'),
  source               text NOT NULL CHECK (source IN ('ksef', 'file', 'imap', 'pdf')),
  taint                text NOT NULL CHECK (taint IN ('trusted', 'internal', 'untrusted')),
  status               text NOT NULL DEFAULT 'ingested' CHECK (status IN ('ingested', 'pending_aux', 'needs_attention')),
  kind                 text NOT NULL CHECK (kind IN ('vat', 'correction', 'advance')),
  invoice_number       text NOT NULL CHECK (length(invoice_number) BETWEEN 1 AND 128),
  issue_date           date,
  counterparty_id      uuid REFERENCES counterparties (id),
  vendor_name          text CHECK (vendor_name IS NULL OR length(vendor_name) <= 300),
  currency             text NOT NULL DEFAULT 'PLN' CHECK (currency = 'PLN'),
  net_minor            bigint,
  vat_minor            bigint,
  gross_minor          bigint NOT NULL,
  due_date             date,
  corrects_invoice_id  uuid REFERENCES invoices (id),
  attention_reason     text CHECK (attention_reason IS NULL OR length(attention_reason) <= 200),
  created_at           timestamptz NOT NULL DEFAULT now(),
  CHECK (kind = 'correction' OR gross_minor >= 0),
  CHECK (status = 'pending_aux' OR (counterparty_id IS NOT NULL AND net_minor IS NOT NULL AND vat_minor IS NOT NULL AND issue_date IS NOT NULL)),
  CHECK (net_minor IS NULL OR vat_minor IS NULL OR net_minor + vat_minor = gross_minor),
  CHECK (kind <> 'correction' OR corrects_invoice_id IS NOT NULL OR status = 'needs_attention')
);

CREATE INDEX invoices_aux_match_idx ON invoices (invoice_number, gross_minor) WHERE status = 'pending_aux';

CREATE TABLE invoice_lines (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  invoice_id  uuid NOT NULL REFERENCES invoices (id),
  line_no     integer NOT NULL CHECK (line_no >= 1),
  name        text NOT NULL CHECK (length(name) BETWEEN 1 AND 500),
  net_minor   bigint NOT NULL,
  vat_rate    text NOT NULL CHECK (length(vat_rate) BETWEEN 1 AND 8),
  UNIQUE (invoice_id, line_no)
);

-- Dokumenty zrodlowe tej samej faktury (XML z KSeF, wiadomosc, PDF); tresc w magazynie blobow, tu tylko referencja.
CREATE TABLE invoice_documents (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  invoice_id  uuid NOT NULL REFERENCES invoices (id),
  source      text NOT NULL CHECK (source IN ('ksef', 'file', 'imap', 'pdf')),
  blob_ref    text NOT NULL CHECK (length(blob_ref) BETWEEN 1 AND 256),
  sha256      text NOT NULL CHECK (sha256 ~ '^[0-9a-f]{64}$'),
  mime        text NOT NULL CHECK (mime IN ('application/xml', 'application/pdf', 'message/rfc822')),
  created_at  timestamptz NOT NULL DEFAULT now(),
  UNIQUE (invoice_id, sha256)
);

GRANT SELECT, INSERT ON counterparties, invoices, invoice_lines, invoice_documents TO app_rw;
-- Awans rekordu pomocniczego danymi z KSeF: tylko te kolumny, reszta zostaje niezmienna.
GRANT UPDATE (ksef_number, dedup_key, source, taint, status, kind, issue_date, counterparty_id, net_minor, vat_minor, due_date, corrects_invoice_id, attention_reason) ON invoices TO app_rw;
