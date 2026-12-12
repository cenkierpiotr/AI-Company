-- W52 Task 1: zamowienia zakupu. `po_ref` to numer zamowienia, ktory wraca w imporcie PO (purchase_orders.po_number) i w dopasowaniu P2P.
-- Jedno zamowienie na zapotrzebowanie; wyslanie (dispatch_ref) tylko po zatwierdzeniu czlowieka (decided_by).

CREATE TABLE proc_purchase_orders (
  id             uuid PRIMARY KEY,
  po_ref         text NOT NULL UNIQUE CHECK (po_ref ~ '^[A-Za-z0-9:_./-]{1,100}$'),
  requisition_id uuid NOT NULL UNIQUE REFERENCES proc_requisitions (id),
  rfq_id         uuid NOT NULL REFERENCES proc_rfqs (id),
  supplier_ref   text NOT NULL CHECK (supplier_ref ~ '^[A-Za-z0-9:_./-]{1,100}$'),
  status         text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'approved', 'rejected', 'sent')),
  decided_by     uuid,
  dispatch_ref   text CHECK (dispatch_ref IS NULL OR dispatch_ref ~ '^[A-Za-z0-9:_./-]{1,100}$'),
  created_at     timestamptz NOT NULL,
  CHECK ((status = 'draft') = (decided_by IS NULL)),
  CHECK ((status = 'sent') = (dispatch_ref IS NOT NULL))
);

GRANT SELECT, INSERT ON proc_purchase_orders TO app_rw;
GRANT UPDATE (status, decided_by, dispatch_ref) ON proc_purchase_orders TO app_rw;
