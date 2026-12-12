-- W52 Task 3: produkcja, czesc 1 (BOM, czyli struktura wyrobu). Kody referencyjne, bez cen, walut i jednostek.
-- BOM jest idempotentny po `ref`; komponent wystepuje w BOM najwyzej raz. Bez RLS, bez DELETE.

CREATE TABLE prod_boms (
  id          uuid PRIMARY KEY,
  ref         text NOT NULL UNIQUE CHECK (ref ~ '^[A-Za-z0-9:_./-]{1,100}$'),
  product_ref text NOT NULL CHECK (product_ref ~ '^[A-Za-z0-9:_./-]{1,100}$'),
  created_at  timestamptz NOT NULL
);

CREATE TABLE prod_bom_lines (
  bom_id        uuid NOT NULL REFERENCES prod_boms (id),
  component_ref text NOT NULL CHECK (component_ref ~ '^[A-Za-z0-9:_./-]{1,100}$'),
  qty           integer NOT NULL CHECK (qty BETWEEN 1 AND 100000),
  PRIMARY KEY (bom_id, component_ref)
);

GRANT SELECT, INSERT ON prod_boms, prod_bom_lines TO app_rw;
