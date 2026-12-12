-- W52 Task 1: zakupy, czesc 1 (zapotrzebowania, RFQ, oferty). Kody referencyjne zamiast nazw i danych osobowych; bez cen i walut.
-- Jedno zapotrzebowanie ma najwyzej jeden RFQ (idempotencja), oferta jest jedna na (RFQ, dostawca).
-- Konwencja repo: bez RLS, uprawnienia kolumnowe dla app_rw, bez DELETE.

CREATE TABLE proc_requisitions (
  id           uuid PRIMARY KEY,
  ref          text NOT NULL UNIQUE CHECK (ref ~ '^[A-Za-z0-9:_./-]{1,100}$'),
  item_ref     text NOT NULL CHECK (item_ref ~ '^[A-Za-z0-9:_./-]{1,100}$'),
  qty          integer NOT NULL CHECK (qty BETWEEN 1 AND 1000000),
  requested_by uuid NOT NULL,
  status       text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'submitted', 'approved', 'rejected', 'ordered')),
  decided_by   uuid,
  created_at   timestamptz NOT NULL,
  CHECK (decided_by IS NULL OR decided_by <> requested_by),
  CHECK (status NOT IN ('approved', 'rejected', 'ordered') OR decided_by IS NOT NULL)
);

CREATE TABLE proc_rfqs (
  id             uuid PRIMARY KEY,
  requisition_id uuid NOT NULL UNIQUE REFERENCES proc_requisitions (id),
  status         text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'sent')),
  sent_by        uuid,
  created_at     timestamptz NOT NULL,
  CHECK ((status = 'sent') = (sent_by IS NOT NULL))
);

CREATE TABLE proc_rfq_suppliers (
  rfq_id       uuid NOT NULL REFERENCES proc_rfqs (id),
  supplier_ref text NOT NULL CHECK (supplier_ref ~ '^[A-Za-z0-9:_./-]{1,100}$'),
  PRIMARY KEY (rfq_id, supplier_ref)
);

CREATE TABLE proc_quotes (
  rfq_id         uuid NOT NULL REFERENCES proc_rfqs (id),
  supplier_ref   text NOT NULL CHECK (supplier_ref ~ '^[A-Za-z0-9:_./-]{1,100}$'),
  lead_time_days integer NOT NULL CHECK (lead_time_days BETWEEN 1 AND 365),
  created_at     timestamptz NOT NULL,
  PRIMARY KEY (rfq_id, supplier_ref),
  FOREIGN KEY (rfq_id, supplier_ref) REFERENCES proc_rfq_suppliers (rfq_id, supplier_ref)
);

GRANT SELECT, INSERT ON proc_requisitions, proc_rfqs, proc_rfq_suppliers, proc_quotes TO app_rw;
GRANT UPDATE (status, decided_by) ON proc_requisitions TO app_rw;
GRANT UPDATE (status, sent_by) ON proc_rfqs TO app_rw;
