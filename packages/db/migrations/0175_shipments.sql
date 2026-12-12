-- W47 Logistyka: przesylki, protokoly szkody i odbiory zwrotow. Kazda akcja u przewoznika wymaga zatwierdzenia czlowieka:
-- przesylka powstaje jako draft, zlecenie odbioru (pickup_ref) zapisuje sie dopiero po approval. Evidence to referencje blobow, nie tresc.

CREATE TABLE shipments (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  order_ref   text NOT NULL UNIQUE CHECK (order_ref ~ '^[A-Za-z0-9:_./-]{1,100}$'),
  status      text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'approved', 'in_transit', 'delivered', 'damaged')),
  pickup_ref  text CHECK (pickup_ref IS NULL OR pickup_ref ~ '^[A-Za-z0-9:_./-]{1,100}$'),
  approved_by uuid,
  created_at  timestamptz NOT NULL
);

CREATE TABLE shipment_items (
  shipment_id uuid NOT NULL REFERENCES shipments (id),
  sku         text NOT NULL REFERENCES warehouse_stock (sku),
  qty         integer NOT NULL CHECK (qty > 0),
  PRIMARY KEY (shipment_id, sku)
);

CREATE TABLE damage_protocols (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  shipment_id   uuid NOT NULL UNIQUE REFERENCES shipments (id),
  evidence_refs jsonb NOT NULL CHECK (jsonb_typeof(evidence_refs) = 'array' AND jsonb_array_length(evidence_refs) BETWEEN 1 AND 20),
  created_at    timestamptz NOT NULL
);

CREATE TABLE return_pickups (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  shipment_id uuid NOT NULL UNIQUE REFERENCES shipments (id),
  status      text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'approved', 'rejected')),
  pickup_ref  text CHECK (pickup_ref IS NULL OR pickup_ref ~ '^[A-Za-z0-9:_./-]{1,100}$'),
  approved_by uuid,
  created_at  timestamptz NOT NULL
);

GRANT SELECT, INSERT ON shipments, shipment_items, damage_protocols, return_pickups TO app_rw;
GRANT UPDATE (status, pickup_ref, approved_by) ON shipments TO app_rw;
GRANT UPDATE (status, pickup_ref, approved_by) ON return_pickups TO app_rw;
