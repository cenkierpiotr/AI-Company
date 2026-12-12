-- W49 service-billing: cenniki stawek i wpisy czasu T&M. Kwoty w groszach (bigint), waluta PLN, klient tylko jako client_ref (bez danych osobowych).
-- Zatwierdzenie wpisu (approved_by) wylacznie czlowiek; wpis invoiced musi wskazywac szkic faktury.

CREATE TABLE sb_rate_cards (
  id                uuid PRIMARY KEY,
  client_ref        text NOT NULL CHECK (length(client_ref) BETWEEN 1 AND 100),
  role              text NOT NULL CHECK (length(role) BETWEEN 1 AND 100),
  hourly_rate_minor bigint NOT NULL CHECK (hourly_rate_minor > 0),
  currency          text NOT NULL DEFAULT 'PLN' CHECK (currency = 'PLN'),
  valid_from        date NOT NULL,
  valid_to          date,
  created_at        timestamptz NOT NULL,
  CHECK (valid_to IS NULL OR valid_to >= valid_from),
  UNIQUE (client_ref, role, valid_from)
);

CREATE TABLE sb_time_entries (
  id               uuid PRIMARY KEY,
  entry_key        text NOT NULL UNIQUE CHECK (length(entry_key) BETWEEN 1 AND 200),
  project_id       uuid NOT NULL,
  client_ref       text NOT NULL CHECK (length(client_ref) BETWEEN 1 AND 100),
  worked_on        date NOT NULL,
  minutes          integer NOT NULL CHECK (minutes BETWEEN 1 AND 1440),
  role             text NOT NULL CHECK (length(role) BETWEEN 1 AND 100),
  description      text NOT NULL CHECK (length(description) BETWEEN 1 AND 500),
  billable         boolean NOT NULL DEFAULT true,
  status           text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'approved', 'invoiced')),
  approved_by      uuid,
  invoice_draft_id uuid,
  created_at       timestamptz NOT NULL,
  approved_at      timestamptz,
  CHECK (status = 'draft' OR approved_by IS NOT NULL),
  CHECK ((status = 'invoiced') = (invoice_draft_id IS NOT NULL))
);
CREATE INDEX sb_time_entries_client_idx ON sb_time_entries (client_ref, status, worked_on);

GRANT SELECT, INSERT ON sb_rate_cards TO app_rw;
GRANT SELECT, INSERT ON sb_time_entries TO app_rw;
GRANT UPDATE (status, approved_by, invoice_draft_id, approved_at) ON sb_time_entries TO app_rw;
