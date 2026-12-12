-- W48 Task 5: ksiega glowna. Plan kont i okresy ksiegowe. Brak danych osobowych i walut: kwoty to liczby calkowite (jednostki podstawowe).
-- Okres zamyka sie jednokierunkowo (closed nie wraca do open): korekty tylko storno w otwartym okresie.
-- Konwencja repo: bez RLS (uprawnienia kolumnowe dla app_rw).

CREATE TABLE ledger_accounts (
  code        text PRIMARY KEY CHECK (code ~ '^[0-9]{3,10}$'),
  name        text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 120),
  kind        text NOT NULL CHECK (kind IN ('asset', 'liability', 'equity', 'revenue', 'expense')),
  active      boolean NOT NULL DEFAULT true,
  created_at  timestamptz NOT NULL
);

CREATE TABLE ledger_periods (
  period      text PRIMARY KEY CHECK (period ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'),
  status      text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'closed')),
  closed_by   uuid,
  closed_at   timestamptz,
  CHECK ((status = 'closed') = (closed_at IS NOT NULL)),
  CHECK ((status = 'closed') = (closed_by IS NOT NULL))
);

CREATE TABLE ledger_close_requests (
  period        text PRIMARY KEY CHECK (period ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'),
  status        text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected')),
  requested_by  uuid NOT NULL,
  intent_id     text NOT NULL CHECK (intent_id ~ '^[A-Za-z0-9_:-]{1,80}$'),
  requested_at  timestamptz NOT NULL,
  decided_by    uuid,
  decided_at    timestamptz,
  CHECK ((decided_by IS NULL) = (decided_at IS NULL))
);

-- Brak DELETE: konta i okresy sa trwale. Zmiana planu kont: tylko dezaktywacja.
GRANT SELECT, INSERT ON ledger_accounts, ledger_periods, ledger_close_requests TO app_rw;
GRANT UPDATE (name, active) ON ledger_accounts TO app_rw;
GRANT UPDATE (status, closed_by, closed_at) ON ledger_periods TO app_rw;
GRANT UPDATE (status, decided_by, decided_at) ON ledger_close_requests TO app_rw;

-- Zamkniety okres nie wraca do otwartego.
CREATE FUNCTION ledger_period_no_reopen() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.status = 'closed' AND NEW.status <> 'closed' THEN
    RAISE EXCEPTION 'okres % jest zamkniety; korekty tylko storno', OLD.period USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER ledger_period_no_reopen_trg BEFORE UPDATE ON ledger_periods FOR EACH ROW EXECUTE FUNCTION ledger_period_no_reopen();
