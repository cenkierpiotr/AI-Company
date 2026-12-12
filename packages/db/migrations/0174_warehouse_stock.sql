-- W47 Logistyka: stan magazynu i rezerwacje. Stan nigdy nie schodzi ponizej zera (CHECK), rezerwacja nie przekracza stanu.
-- Rezerwacja idempotentna po (order_ref, sku). Ilosci w sztukach, bez cen.

CREATE TABLE warehouse_stock (
  sku      text PRIMARY KEY CHECK (sku ~ '^[A-Za-z0-9._-]{1,64}$'),
  on_hand  integer NOT NULL DEFAULT 0 CHECK (on_hand >= 0),
  reserved integer NOT NULL DEFAULT 0 CHECK (reserved >= 0),
  CHECK (reserved <= on_hand)
);

CREATE TABLE stock_reservations (
  order_ref  text NOT NULL CHECK (order_ref ~ '^[A-Za-z0-9:_./-]{1,100}$'),
  sku        text NOT NULL REFERENCES warehouse_stock (sku),
  qty        integer NOT NULL CHECK (qty > 0),
  status     text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'released', 'shipped')),
  created_at timestamptz NOT NULL,
  PRIMARY KEY (order_ref, sku)
);

GRANT SELECT, INSERT ON warehouse_stock TO app_rw;
GRANT UPDATE (on_hand, reserved) ON warehouse_stock TO app_rw;
GRANT SELECT, INSERT ON stock_reservations TO app_rw;
GRANT UPDATE (status) ON stock_reservations TO app_rw;
