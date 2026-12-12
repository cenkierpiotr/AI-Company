-- W48 Task 6: wiersze wyciagu bankowego importowane przez port (tryb draft/odczyt). Kwota ze znakiem: wplyw > 0, wyplyw < 0.
-- Tytul przelewu to tekst techniczny ograniczony do znakow bezpiecznych (bez numerow rachunkow i danych osobowych, walidacja w serwisie).
-- Wiersz idempotentny po (statement_ref, line_ref). Dopasowanie tworzy WYLACZNIE zapis roboczy, ksiegowanie zatwierdza czlowiek.

CREATE TABLE ledger_bank_lines (
  id            uuid PRIMARY KEY,
  statement_ref text NOT NULL CHECK (statement_ref ~ '^[A-Za-z0-9_:-]{1,64}$'),
  line_ref      text NOT NULL CHECK (line_ref ~ '^[A-Za-z0-9_:-]{1,64}$'),
  booked_on     date NOT NULL,
  amount_minor  bigint NOT NULL CHECK (amount_minor <> 0),
  reference     text NOT NULL CHECK (char_length(reference) <= 140),
  status        text NOT NULL DEFAULT 'imported' CHECK (status IN ('imported', 'matched', 'unmatched')),
  open_item_id  uuid REFERENCES ledger_open_items (id),
  entry_id      uuid REFERENCES ledger_entries (id),
  imported_at   timestamptz NOT NULL,
  UNIQUE (statement_ref, line_ref),
  CHECK ((status = 'matched') = (entry_id IS NOT NULL))
);
CREATE INDEX ledger_bank_lines_status_idx ON ledger_bank_lines (status, booked_on);

GRANT SELECT, INSERT ON ledger_bank_lines TO app_rw;
GRANT UPDATE (status, open_item_id, entry_id) ON ledger_bank_lines TO app_rw;
