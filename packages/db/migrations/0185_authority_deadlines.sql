-- W47 Task 8: terminarz skladania do urzedow. Jeden termin na (rodzaj, okres); filing_id wiaze go ze zlozonym zgloszeniem.

CREATE TABLE authority_deadlines (
  id         uuid PRIMARY KEY,
  kind       text NOT NULL CHECK (kind IN ('jpk_v7', 'zus_dra', 'edeklaracja')),
  period     text NOT NULL CHECK (period ~ '^\d{4}-(0[1-9]|1[0-2])$'),
  due_date   date NOT NULL,
  status     text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'filed')),
  filing_id  uuid REFERENCES authority_filings (id),
  created_at timestamptz NOT NULL,
  CHECK ((status = 'filed') = (filing_id IS NOT NULL)),
  UNIQUE (kind, period)
);

GRANT SELECT, INSERT ON authority_deadlines TO app_rw;
GRANT UPDATE (status, filing_id) ON authority_deadlines TO app_rw;
