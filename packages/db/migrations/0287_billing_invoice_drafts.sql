-- W49 service-billing: szkice faktur (tryb draft, ADR-0023: modul niczego nie wystawia). Suma kontrolna brutto = netto + VAT w CHECK.
-- Zatwierdzenie szkicu wylacznie czlowiek; handed_off wymaga external_ref z portu. entry_id UNIQUE = wpis czasu rozliczony najwyzej raz.

CREATE TABLE sb_invoice_drafts (
  id            uuid PRIMARY KEY,
  client_ref    text NOT NULL CHECK (length(client_ref) BETWEEN 1 AND 100),
  period_from   date NOT NULL,
  period_to     date NOT NULL,
  currency      text NOT NULL DEFAULT 'PLN' CHECK (currency = 'PLN'),
  net_minor     bigint NOT NULL CHECK (net_minor >= 0),
  vat_rate_bp   integer NOT NULL CHECK (vat_rate_bp BETWEEN 0 AND 10000),
  vat_minor     bigint NOT NULL CHECK (vat_minor >= 0),
  gross_minor   bigint NOT NULL CHECK (gross_minor >= 0),
  status        text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'approved', 'handed_off')),
  approved_by   uuid,
  external_ref  text CHECK (external_ref IS NULL OR length(external_ref) BETWEEN 1 AND 200),
  created_at    timestamptz NOT NULL,
  approved_at   timestamptz,
  handed_off_at timestamptz,
  CHECK (period_to >= period_from),
  CHECK (gross_minor = net_minor + vat_minor),
  CHECK (status = 'draft' OR approved_by IS NOT NULL),
  CHECK ((status = 'handed_off') = (external_ref IS NOT NULL)),
  UNIQUE (client_ref, period_from, period_to)
);

CREATE TABLE sb_invoice_draft_lines (
  id           uuid PRIMARY KEY,
  draft_id     uuid NOT NULL REFERENCES sb_invoice_drafts (id),
  kind         text NOT NULL CHECK (kind IN ('time', 'fixed')),
  entry_id     uuid UNIQUE REFERENCES sb_time_entries (id),
  description  text NOT NULL CHECK (length(description) BETWEEN 1 AND 500),
  minutes      integer,
  rate_minor   bigint,
  amount_minor bigint NOT NULL CHECK (amount_minor >= 0),
  created_at   timestamptz NOT NULL,
  CHECK ((kind = 'time') = (entry_id IS NOT NULL)),
  CHECK (kind = 'time' OR (minutes IS NULL AND rate_minor IS NULL)),
  CHECK (kind <> 'time' OR (minutes BETWEEN 1 AND 1440 AND rate_minor > 0)),
  UNIQUE (draft_id, description)
);
CREATE INDEX sb_invoice_draft_lines_draft_idx ON sb_invoice_draft_lines (draft_id);

GRANT SELECT, INSERT ON sb_invoice_drafts TO app_rw;
GRANT UPDATE (status, approved_by, external_ref, approved_at, handed_off_at) ON sb_invoice_drafts TO app_rw;
GRANT SELECT, INSERT ON sb_invoice_draft_lines TO app_rw;
