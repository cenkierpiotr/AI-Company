-- W49 Task 4: budzet projektu (plan wg kategorii) i koszty rzeczywiste zsynchronizowane z ksiegi przez port LedgerPort.
-- Kwoty w jednostkach minor (bigint), bez waluty. Zatwierdzenie budzetu tylko przez czlowieka (approved_by).

CREATE TABLE project_budgets (
  project_id          uuid PRIMARY KEY REFERENCES projects (id),
  status              text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'submitted', 'approved')),
  approved_by         uuid,
  approved_at         timestamptz,
  overrun_notified_at timestamptz,
  CHECK ((status = 'approved') = (approved_by IS NOT NULL)),
  CHECK ((approved_by IS NULL) = (approved_at IS NULL))
);

CREATE TABLE project_budget_lines (
  project_id    uuid NOT NULL REFERENCES projects (id),
  category      text NOT NULL CHECK (category IN ('labor', 'materials', 'external', 'other')),
  planned_minor bigint NOT NULL CHECK (planned_minor >= 0),
  PRIMARY KEY (project_id, category)
);

CREATE TABLE project_cost_actuals (
  project_id   uuid NOT NULL REFERENCES projects (id),
  entry_ref    text NOT NULL CHECK (length(entry_ref) BETWEEN 1 AND 120),
  category     text NOT NULL CHECK (category IN ('labor', 'materials', 'external', 'other')),
  amount_minor bigint NOT NULL,
  synced_at    timestamptz NOT NULL,
  PRIMARY KEY (project_id, entry_ref)
);

GRANT SELECT, INSERT ON project_budgets, project_budget_lines, project_cost_actuals TO app_rw;
GRANT UPDATE (status, approved_by, approved_at, overrun_notified_at) ON project_budgets TO app_rw;
GRANT UPDATE (planned_minor) ON project_budget_lines TO app_rw;
