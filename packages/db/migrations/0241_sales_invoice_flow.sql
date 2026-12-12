-- W48 Task 7: obieg zamowienie-do-gotowki. Liczniki numeracji (rok, rodzaj), wysylka do KSeF (tylko tryby draft i sandbox)
-- oraz powiazanie faktury z naleznoscia w windykacji. Produkcyjnej wysylki do KSeF ten modul nie robi (CHECK na trybie).

CREATE TABLE sales_invoice_counters (
  kind      text NOT NULL CHECK (kind IN ('invoice', 'correction')),
  year      integer NOT NULL CHECK (year BETWEEN 2000 AND 2200),
  last_no   integer NOT NULL CHECK (last_no >= 0),
  PRIMARY KEY (kind, year)
);

CREATE TABLE sales_invoice_dispatches (
  invoice_id     uuid PRIMARY KEY REFERENCES sales_invoices (id),
  mode           text NOT NULL CHECK (mode IN ('draft', 'sandbox')),
  status         text NOT NULL CHECK (status IN ('prepared', 'submitted')),
  ksef_ref       text CHECK (ksef_ref IS NULL OR length(ksef_ref) BETWEEN 1 AND 200),
  payload_sha256 text NOT NULL CHECK (payload_sha256 ~ '^[0-9a-f]{64}$'),
  dispatched_by  uuid NOT NULL,
  created_at     timestamptz NOT NULL,
  CHECK ((status = 'submitted') = (ksef_ref IS NOT NULL)),
  CHECK (mode = 'sandbox' OR status = 'prepared')
);

CREATE TABLE sales_invoice_receivables (
  invoice_id    uuid PRIMARY KEY REFERENCES sales_invoices (id),
  receivable_id uuid NOT NULL,
  created_at    timestamptz NOT NULL
);

GRANT SELECT, INSERT, UPDATE ON sales_invoice_counters TO app_rw;
GRANT SELECT, INSERT ON sales_invoice_dispatches, sales_invoice_receivables TO app_rw;
GRANT UPDATE (status, ksef_ref) ON sales_invoice_dispatches TO app_rw;
