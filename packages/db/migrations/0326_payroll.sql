-- W50 Task 6: place (pracownicy jako uuid bez nazwisk, czas pracy, retencja RODO). Kwoty to liczby calkowite bez waluty.
-- Dane placowe sa danymi osobowymi: retention_until, usuwanie wygaslych wpisow (DELETE tylko na czasie pracy).

CREATE TABLE payroll_employees (
  employee_ref   uuid PRIMARY KEY,
  contract_kind  text NOT NULL CHECK (contract_kind IN ('employment', 'mandate', 'b2b')),
  base_minor     bigint NOT NULL CHECK (base_minor >= 0),
  active         boolean NOT NULL DEFAULT true,
  retention_until date,
  created_at     timestamptz NOT NULL
);

CREATE TABLE payroll_timesheets (
  employee_ref    uuid NOT NULL REFERENCES payroll_employees (employee_ref),
  period          text NOT NULL CHECK (period ~ '^\d{4}-(0[1-9]|1[0-2])$'),
  hours_worked    integer NOT NULL CHECK (hours_worked BETWEEN 0 AND 744),
  overtime_hours  integer NOT NULL DEFAULT 0 CHECK (overtime_hours BETWEEN 0 AND 744),
  absence_days    integer NOT NULL DEFAULT 0 CHECK (absence_days BETWEEN 0 AND 31),
  retention_until date NOT NULL,
  PRIMARY KEY (employee_ref, period)
);

GRANT SELECT, INSERT ON payroll_employees, payroll_timesheets TO app_rw;
GRANT UPDATE (base_minor, active, retention_until) ON payroll_employees TO app_rw;
GRANT UPDATE (hours_worked, overtime_hours, absence_days) ON payroll_timesheets TO app_rw;
GRANT DELETE ON payroll_timesheets TO app_rw;
