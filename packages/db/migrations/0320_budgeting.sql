-- W50 Task 3: budzetowanie (centra kosztow, budzety roczne, plan miesieczny). Brak danych osobowych; kwoty to liczby calkowite bez waluty.
-- Zatwierdzony budzet jest niezmienny (UPDATE tylko status/approved_*; linie planu blokuje logika serwisu i status).
-- Konwencja repo: bez RLS (uprawnienia kolumnowe dla app_rw).

CREATE TABLE budgeting_cost_centers (
  id         uuid PRIMARY KEY,
  code       text NOT NULL UNIQUE CHECK (code ~ '^[A-Z0-9][A-Z0-9-]{1,19}$'),
  name       text NOT NULL CHECK (length(name) BETWEEN 1 AND 200),
  status     text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'closed')),
  created_at timestamptz NOT NULL
);

CREATE TABLE budgeting_budgets (
  id             uuid PRIMARY KEY,
  fiscal_year    integer NOT NULL CHECK (fiscal_year BETWEEN 2000 AND 2100),
  cost_center_id uuid NOT NULL REFERENCES budgeting_cost_centers (id),
  status         text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'approved')),
  approved_by    uuid,
  approved_at    timestamptz,
  created_at     timestamptz NOT NULL,
  CHECK ((status = 'approved') = (approved_by IS NOT NULL AND approved_at IS NOT NULL)),
  UNIQUE (fiscal_year, cost_center_id)
);

CREATE TABLE budgeting_lines (
  budget_id  uuid NOT NULL REFERENCES budgeting_budgets (id),
  month      integer NOT NULL CHECK (month BETWEEN 1 AND 12),
  plan_minor bigint NOT NULL CHECK (plan_minor >= 0),
  PRIMARY KEY (budget_id, month)
);

GRANT SELECT, INSERT ON budgeting_cost_centers, budgeting_budgets, budgeting_lines TO app_rw;
GRANT UPDATE (status) ON budgeting_cost_centers TO app_rw;
GRANT UPDATE (status, approved_by, approved_at) ON budgeting_budgets TO app_rw;
GRANT UPDATE (plan_minor) ON budgeting_lines TO app_rw;
