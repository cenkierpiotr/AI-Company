-- W48 Task 5: rozrachunki (naleznosci i zobowiazania). Pozycja rozrachunkowa powstaje z zapisu (P2P: zobowiazanie),
-- aktywuje sie dopiero po zaksiegowaniu zapisu (pending -> open), a wplata/wyplata z wyciagu ja rozlicza (open -> settled).
-- Kontrahent to nieprzejrzysta referencja (bez danych osobowych).

CREATE TABLE ledger_open_items (
  id           uuid PRIMARY KEY,
  partner_ref  text NOT NULL CHECK (partner_ref ~ '^[A-Za-z0-9_:-]{1,64}$'),
  kind         text NOT NULL CHECK (kind IN ('receivable', 'payable')),
  doc_ref      text NOT NULL CHECK (doc_ref ~ '^[A-Za-z0-9/_.-]{1,64}$'),
  amount_minor bigint NOT NULL CHECK (amount_minor > 0),
  open_minor   bigint NOT NULL CHECK (open_minor >= 0 AND open_minor <= amount_minor),
  due_date     date NOT NULL,
  status       text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'open', 'settled')),
  entry_id     uuid REFERENCES ledger_entries (id),
  created_at   timestamptz NOT NULL,
  UNIQUE (kind, doc_ref),
  CHECK ((status = 'settled') = (open_minor = 0))
);
CREATE INDEX ledger_open_items_due_idx ON ledger_open_items (due_date) WHERE status = 'open';

GRANT SELECT, INSERT ON ledger_open_items TO app_rw;
GRANT UPDATE (open_minor, status) ON ledger_open_items TO app_rw;
