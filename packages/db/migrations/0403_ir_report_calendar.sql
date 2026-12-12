-- W53 Task 3: kalendarz raportow okresowych i biezacych. Jeden wpis na (rodzaj, okres); daty jako YYYY-MM-DD.

CREATE TABLE ir_report_calendar (
  id         uuid PRIMARY KEY,
  kind       text NOT NULL CHECK (kind IN ('annual', 'half_year', 'quarterly', 'current')),
  period     text NOT NULL CHECK (length(period) BETWEEN 1 AND 20),
  due_date   text NOT NULL CHECK (due_date ~ '^\d{4}-\d{2}-\d{2}$'),
  note       text NOT NULL DEFAULT '' CHECK (length(note) <= 500),
  created_at timestamptz NOT NULL,
  UNIQUE (kind, period)
);

GRANT SELECT, INSERT ON ir_report_calendar TO app_rw;
