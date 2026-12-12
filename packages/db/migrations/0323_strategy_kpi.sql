-- W50 Task 4: KPI (definicje, odczyty z portu, alerty). Alert idempotentny po (kpi, okres) i po (cel, 'activation').

CREATE TABLE strategy_kpis (
  id         uuid PRIMARY KEY,
  code       text NOT NULL UNIQUE CHECK (code ~ '^[A-Z0-9][A-Z0-9_-]{1,29}$'),
  name       text NOT NULL CHECK (length(name) BETWEEN 1 AND 200),
  direction  text NOT NULL CHECK (direction IN ('up', 'down')),
  target     bigint NOT NULL CHECK (target >= 0),
  created_at timestamptz NOT NULL
);

CREATE TABLE strategy_kpi_readings (
  kpi_id  uuid NOT NULL REFERENCES strategy_kpis (id),
  period  text NOT NULL CHECK (period ~ '^\d{4}-(0[1-9]|1[0-2])$'),
  value   bigint NOT NULL CHECK (value >= 0),
  PRIMARY KEY (kpi_id, period)
);

CREATE TABLE strategy_alerts (
  subject_id uuid NOT NULL,
  mark       text NOT NULL CHECK (mark = 'activation' OR mark ~ '^\d{4}-(0[1-9]|1[0-2])$'),
  created_at timestamptz NOT NULL,
  PRIMARY KEY (subject_id, mark)
);

GRANT SELECT, INSERT ON strategy_kpis, strategy_kpi_readings, strategy_alerts TO app_rw;
GRANT UPDATE (target) ON strategy_kpis TO app_rw;
GRANT UPDATE (value) ON strategy_kpi_readings TO app_rw;
