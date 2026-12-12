-- W51 Task 3: plany ciaglosci dzialania i odtwarzania (BCP/DR) oraz testy planow.
-- Klasa RTO to poziom (bez jednostek). Wynik testu (passed/failed) zapisuje czlowiek (executed_by). Jeden test na (plan, dzien).

CREATE TABLE isms_continuity_plans (
  id                 uuid PRIMARY KEY,
  kind               text NOT NULL CHECK (kind IN ('bcp', 'dr')),
  title              text NOT NULL CHECK (length(title) BETWEEN 1 AND 200),
  asset_id           uuid REFERENCES isms_assets (id),
  rto_class          text NOT NULL CHECK (rto_class IN ('tier1', 'tier2', 'tier3')),
  test_interval_days integer NOT NULL DEFAULT 365 CHECK (test_interval_days BETWEEN 30 AND 730),
  owner_ref          uuid NOT NULL,
  status             text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'retired')),
  created_at         timestamptz NOT NULL,
  UNIQUE (kind, title)
);

CREATE TABLE isms_plan_tests (
  id          uuid PRIMARY KEY,
  plan_id     uuid NOT NULL REFERENCES isms_continuity_plans (id),
  planned_on  date NOT NULL,
  status      text NOT NULL DEFAULT 'planned' CHECK (status IN ('planned', 'passed', 'failed', 'cancelled')),
  executed_by uuid,
  executed_on date,
  created_at  timestamptz NOT NULL,
  CHECK ((status IN ('passed', 'failed')) = (executed_by IS NOT NULL)),
  CHECK ((executed_by IS NULL) = (executed_on IS NULL)),
  UNIQUE (plan_id, planned_on)
);

GRANT SELECT, INSERT ON isms_continuity_plans, isms_plan_tests TO app_rw;
GRANT UPDATE (status) ON isms_continuity_plans TO app_rw;
GRANT UPDATE (status, executed_by, executed_on) ON isms_plan_tests TO app_rw;
