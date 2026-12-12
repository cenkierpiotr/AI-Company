-- W48 Task 7: faktury sprzedazowe i korekty (szkic -> zatwierdzenie czlowieka -> numer). Kwoty to calkowite jednostki podstawowe bez waluty.
-- Nabywca to odnosnik do firmy w CRM (uuid), bez danych osobowych. Numer nadawany dopiero przy zatwierdzeniu.
-- Zasada dwoch osob: zatwierdzajacy rozny od autora szkicu (CHECK). Zatwierdzonej faktury nie kasujemy ani nie anulujemy (korekta).
-- Idempotencja: unikalny `idempotency_key`; jedna aktywna faktura na zamowienie. Konwencja repo: bez RLS (uprawnienia kolumnowe dla app_rw).

CREATE TABLE sales_invoices (
  id              uuid PRIMARY KEY,
  kind            text NOT NULL CHECK (kind IN ('invoice', 'correction')),
  number          text UNIQUE,
  buyer_ref       uuid NOT NULL,
  deal_ref        uuid,
  order_ref       text CHECK (order_ref IS NULL OR length(order_ref) BETWEEN 1 AND 100),
  corrects_id     uuid REFERENCES sales_invoices (id),
  status          text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'approved', 'cancelled')),
  idempotency_key text NOT NULL UNIQUE CHECK (length(idempotency_key) BETWEEN 1 AND 200),
  net_minor       bigint NOT NULL,
  vat_minor       bigint NOT NULL,
  gross_minor     bigint NOT NULL,
  delta_minor     bigint,
  issue_date      date NOT NULL,
  due_date        date NOT NULL,
  created_by      uuid NOT NULL,
  approved_by     uuid,
  approved_at     timestamptz,
  created_at      timestamptz NOT NULL,
  CHECK ((kind = 'correction') = (corrects_id IS NOT NULL)),
  CHECK ((kind = 'correction') = (delta_minor IS NOT NULL)),
  CHECK ((status = 'approved') = (number IS NOT NULL AND approved_by IS NOT NULL AND approved_at IS NOT NULL)),
  CHECK (approved_by IS NULL OR approved_by <> created_by),
  CHECK (due_date >= issue_date),
  CHECK (kind = 'correction' OR (net_minor >= 0 AND vat_minor >= 0 AND gross_minor >= 0))
);
CREATE UNIQUE INDEX sales_invoices_order_uq ON sales_invoices (order_ref) WHERE kind = 'invoice' AND status <> 'cancelled' AND order_ref IS NOT NULL;
CREATE INDEX sales_invoices_buyer_idx ON sales_invoices (buyer_ref);

CREATE TABLE sales_invoice_lines (
  invoice_id     uuid NOT NULL REFERENCES sales_invoices (id),
  line_no        integer NOT NULL CHECK (line_no >= 1),
  description    text NOT NULL CHECK (length(description) BETWEEN 1 AND 300),
  quantity       integer NOT NULL CHECK (quantity >= 1),
  unit_net_minor bigint NOT NULL,
  vat_percent    integer NOT NULL CHECK (vat_percent IN (0, 5, 8, 23)),
  PRIMARY KEY (invoice_id, line_no)
);

GRANT SELECT, INSERT ON sales_invoices, sales_invoice_lines TO app_rw;
GRANT UPDATE (status, number, approved_by, approved_at) ON sales_invoices TO app_rw;
