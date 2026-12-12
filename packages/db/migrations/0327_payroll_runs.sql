-- W50 Task 6: lista plac (szkic, zatwierdzenie tylko czlowiek), pozycje oraz szkic DRA. Wyplata i wysylka DRA nie sa wykonywane przez system:
-- tylko szkic i pozycja inboxu dla czlowieka. Dane placowe: retencja RODO (retention_until).

CREATE TABLE payroll_runs (
  id              uuid PRIMARY KEY,
  period          text NOT NULL UNIQUE CHECK (period ~ '^\d{4}-(0[1-9]|1[0-2])$'),
  status          text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'approved')),
  approved_by     uuid,
  approved_at     timestamptz,
  retention_until date NOT NULL,
  created_at      timestamptz NOT NULL,
  CHECK ((status = 'approved') = (approved_by IS NOT NULL AND approved_at IS NOT NULL))
);

CREATE TABLE payroll_run_lines (
  run_id           uuid NOT NULL REFERENCES payroll_runs (id),
  employee_ref     uuid NOT NULL,
  gross_minor      bigint NOT NULL CHECK (gross_minor >= 0),
  deductions_minor bigint NOT NULL CHECK (deductions_minor >= 0),
  net_minor        bigint NOT NULL CHECK (net_minor >= 0),
  PRIMARY KEY (run_id, employee_ref)
);

CREATE TABLE payroll_dra_drafts (
  id                  uuid PRIMARY KEY,
  run_id              uuid NOT NULL UNIQUE REFERENCES payroll_runs (id),
  period              text NOT NULL CHECK (period ~ '^\d{4}-(0[1-9]|1[0-2])$'),
  status              text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'approved')),
  employees_count     integer NOT NULL CHECK (employees_count >= 0),
  total_gross_minor   bigint NOT NULL CHECK (total_gross_minor >= 0),
  total_deductions_minor bigint NOT NULL CHECK (total_deductions_minor >= 0),
  approved_by         uuid,
  approved_at         timestamptz,
  created_at          timestamptz NOT NULL,
  CHECK ((status = 'approved') = (approved_by IS NOT NULL AND approved_at IS NOT NULL))
);

CREATE TABLE payroll_approval_requests (
  subject_id uuid NOT NULL,
  kind       text NOT NULL CHECK (kind IN ('run', 'dra')),
  created_at timestamptz NOT NULL,
  PRIMARY KEY (subject_id, kind)
);

GRANT SELECT, INSERT ON payroll_runs, payroll_run_lines, payroll_dra_drafts, payroll_approval_requests TO app_rw;
GRANT UPDATE (status, approved_by, approved_at) ON payroll_runs, payroll_dra_drafts TO app_rw;
GRANT UPDATE (gross_minor, deductions_minor, net_minor) ON payroll_run_lines TO app_rw;
