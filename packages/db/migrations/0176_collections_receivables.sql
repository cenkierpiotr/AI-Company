-- W47 Task 4: windykacja. Naleznosci, dopasowane wplaty i szkice wezwan (zawsze draft, wysylke zatwierdza czlowiek).
-- Brak walut i danych osobowych: dluznik to nieprzejrzysta referencja (counterparty_ref), kwoty w jednostkach podstawowych jako liczby calkowite.
CREATE TABLE receivables (
  id             uuid PRIMARY KEY,
  debtor_ref     text NOT NULL CHECK (debtor_ref ~ '^[A-Za-z0-9_:-]{1,64}$'),
  invoice_number text NOT NULL CHECK (invoice_number ~ '^[A-Za-z0-9/_.-]{1,64}$'),
  amount_minor   bigint NOT NULL CHECK (amount_minor > 0),
  balance_minor  bigint NOT NULL CHECK (balance_minor >= 0 AND balance_minor <= amount_minor),
  due_date       date NOT NULL,
  status         text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'in_settlement', 'settled')),
  created_at     timestamptz NOT NULL,
  UNIQUE (invoice_number)
);
CREATE INDEX receivables_due_idx ON receivables (due_date) WHERE status <> 'settled';

CREATE TABLE bank_matches (
  tx_id         text PRIMARY KEY CHECK (tx_id ~ '^[A-Za-z0-9_:-]{1,64}$'),
  receivable_id uuid REFERENCES receivables (id),
  amount_minor  bigint NOT NULL CHECK (amount_minor > 0),
  status        text NOT NULL CHECK (status IN ('matched', 'applied', 'unmatched')),
  received_at   timestamptz NOT NULL
);

CREATE TABLE dunning_drafts (
  id            uuid PRIMARY KEY,
  receivable_id uuid NOT NULL REFERENCES receivables (id),
  step          text NOT NULL CHECK (step IN ('polite', 'reminder', 'demand')),
  status        text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'approved', 'cancelled')),
  body          text NOT NULL CHECK (char_length(body) <= 4000),
  created_at    timestamptz NOT NULL,
  UNIQUE (receivable_id, step)
);

GRANT SELECT, INSERT ON receivables, bank_matches, dunning_drafts TO app_rw;
GRANT UPDATE (balance_minor, status) ON receivables TO app_rw;
GRANT UPDATE (receivable_id, status) ON bank_matches TO app_rw;
GRANT UPDATE (status) ON dunning_drafts TO app_rw;
