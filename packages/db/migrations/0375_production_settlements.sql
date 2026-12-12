-- W52 Task 3: produkcja, czesc 3 (rozliczenie zlecenia: zuzycie komponentow). Jeden wiersz na (zlecenie, komponent), niezmienny po zamknieciu.

CREATE TABLE prod_settlements (
  order_id      uuid NOT NULL REFERENCES prod_orders (id),
  component_ref text NOT NULL CHECK (component_ref ~ '^[A-Za-z0-9:_./-]{1,100}$'),
  consumed_qty  integer NOT NULL CHECK (consumed_qty >= 0),
  created_at    timestamptz NOT NULL,
  PRIMARY KEY (order_id, component_ref)
);

GRANT SELECT, INSERT ON prod_settlements TO app_rw;
