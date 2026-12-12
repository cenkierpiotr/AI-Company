-- W48 Task 5: zapisy ksiegowe (dziennik). Naglowek + pozycje (konto, strona, kwota). Pozycje sa niezmienne (tylko INSERT),
-- zapis zaksiegowany nie ma edycji: korekta wylacznie storno (nowy zapis z odwroconymi stronami, reverses_entry_id).
-- Zapis niezbilansowany nie moze zostac zaksiegowany (trigger), zapis w zamknietym okresie tez.
-- Opis bez danych osobowych (limit 200 znakow, walidacja w serwisie); kontrahent to nieprzejrzysta referencja.

CREATE TABLE ledger_entries (
  id                uuid PRIMARY KEY,
  period            text NOT NULL REFERENCES ledger_periods (period),
  booked_on         date NOT NULL,
  description       text NOT NULL CHECK (char_length(description) BETWEEN 1 AND 200),
  source_kind       text NOT NULL CHECK (source_kind IN ('manual', 'p2p', 'bank', 'reversal')),
  source_ref        text NOT NULL CHECK (source_ref ~ '^[A-Za-z0-9_:/.-]{1,80}$'),
  status            text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'posted')),
  reverses_entry_id uuid REFERENCES ledger_entries (id),
  open_item_id      uuid,
  open_item_effect  text CHECK (open_item_effect IN ('activate', 'settle')),
  settle_minor      bigint CHECK (settle_minor > 0),
  created_by        uuid NOT NULL,
  created_by_kind   text NOT NULL CHECK (created_by_kind IN ('human', 'agent', 'system')),
  created_at        timestamptz NOT NULL,
  posted_by         uuid,
  posted_at         timestamptz,
  UNIQUE (source_kind, source_ref),
  CHECK ((status = 'posted') = (posted_at IS NOT NULL)),
  CHECK ((status = 'posted') = (posted_by IS NOT NULL)),
  CHECK ((open_item_id IS NULL) = (open_item_effect IS NULL))
);
-- Jeden storno na zapis.
CREATE UNIQUE INDEX ledger_entries_reverses_uq ON ledger_entries (reverses_entry_id) WHERE reverses_entry_id IS NOT NULL;
CREATE INDEX ledger_entries_period_idx ON ledger_entries (period, status);

CREATE TABLE ledger_lines (
  entry_id      uuid NOT NULL REFERENCES ledger_entries (id),
  line_no       integer NOT NULL CHECK (line_no >= 1),
  account_code  text NOT NULL REFERENCES ledger_accounts (code),
  side          text NOT NULL CHECK (side IN ('debit', 'credit')),
  amount_minor  bigint NOT NULL CHECK (amount_minor > 0),
  PRIMARY KEY (entry_id, line_no)
);

GRANT SELECT, INSERT ON ledger_entries, ledger_lines TO app_rw;
GRANT UPDATE (status, posted_by, posted_at) ON ledger_entries TO app_rw;

-- Ksiegowanie: okres otwarty, zapis zbilansowany (suma debetow = suma kredytow, co najmniej 2 pozycje).
CREATE FUNCTION ledger_entry_post_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  d bigint; c bigint; n integer; st text;
BEGIN
  IF OLD.status = 'posted' THEN
    RAISE EXCEPTION 'zapis % jest zaksiegowany; korekta tylko storno', OLD.id USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.status = 'posted' THEN
    SELECT status INTO st FROM ledger_periods WHERE period = NEW.period;
    IF st IS DISTINCT FROM 'open' THEN
      RAISE EXCEPTION 'okres % nie jest otwarty', NEW.period USING ERRCODE = 'check_violation';
    END IF;
    SELECT COALESCE(SUM(amount_minor) FILTER (WHERE side = 'debit'), 0), COALESCE(SUM(amount_minor) FILTER (WHERE side = 'credit'), 0), COUNT(*)
      INTO d, c, n FROM ledger_lines WHERE entry_id = NEW.id;
    IF n < 2 OR d <> c THEN
      RAISE EXCEPTION 'zapis % niezbilansowany', NEW.id USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER ledger_entry_post_guard_trg BEFORE UPDATE ON ledger_entries FOR EACH ROW EXECUTE FUNCTION ledger_entry_post_guard();

-- Pozycje dopisuje sie tylko do zapisu roboczego.
CREATE FUNCTION ledger_line_insert_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE st text;
BEGIN
  SELECT status INTO st FROM ledger_entries WHERE id = NEW.entry_id;
  IF st IS DISTINCT FROM 'draft' THEN
    RAISE EXCEPTION 'pozycje mozna dodawac tylko do zapisu roboczego' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER ledger_line_insert_guard_trg BEFORE INSERT ON ledger_lines FOR EACH ROW EXECUTE FUNCTION ledger_line_insert_guard();
