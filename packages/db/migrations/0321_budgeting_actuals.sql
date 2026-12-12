-- W50 Task 3: wykonanie, forecast i alerty odchylen. Alert jest idempotentny po (budzet, okres); znacznik 'approval' to wniosek o zatwierdzenie.

CREATE TABLE budgeting_actuals (
  cost_center_id uuid NOT NULL REFERENCES budgeting_cost_centers (id),
  period         text NOT NULL CHECK (period ~ '^\d{4}-(0[1-9]|1[0-2])$'),
  actual_minor   bigint NOT NULL CHECK (actual_minor >= 0),
  PRIMARY KEY (cost_center_id, period)
);

CREATE TABLE budgeting_forecasts (
  budget_id      uuid NOT NULL REFERENCES budgeting_budgets (id),
  month          integer NOT NULL CHECK (month BETWEEN 1 AND 12),
  forecast_minor bigint NOT NULL CHECK (forecast_minor >= 0),
  computed_at    timestamptz NOT NULL,
  PRIMARY KEY (budget_id, month)
);

CREATE TABLE budgeting_variance_alerts (
  budget_id  uuid NOT NULL REFERENCES budgeting_budgets (id),
  period     text NOT NULL CHECK (period = 'approval' OR period ~ '^\d{4}-(0[1-9]|1[0-2])$'),
  created_at timestamptz NOT NULL,
  PRIMARY KEY (budget_id, period)
);

GRANT SELECT, INSERT ON budgeting_actuals, budgeting_forecasts, budgeting_variance_alerts TO app_rw;
GRANT UPDATE (actual_minor) ON budgeting_actuals TO app_rw;
GRANT UPDATE (forecast_minor, computed_at) ON budgeting_forecasts TO app_rw;
