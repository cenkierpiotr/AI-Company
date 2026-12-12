-- W52 Task 3: produkcja, czesc 2 (zlecenia produkcyjne). Uruchomienie (released) i zamkniecie (closed) wylacznie przez czlowieka:
-- CHECK wymusza released_by / closed_by. Jedno zlecenie na `ref`.

CREATE TABLE prod_orders (
  id            uuid PRIMARY KEY,
  ref           text NOT NULL UNIQUE CHECK (ref ~ '^[A-Za-z0-9:_./-]{1,100}$'),
  bom_id        uuid NOT NULL REFERENCES prod_boms (id),
  qty           integer NOT NULL CHECK (qty BETWEEN 1 AND 1000000),
  planned_start date,
  planned_end   date,
  status        text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'planned', 'release_proposed', 'released', 'closed')),
  released_by   uuid,
  closed_by     uuid,
  dispatch_ref  text CHECK (dispatch_ref IS NULL OR dispatch_ref ~ '^[A-Za-z0-9:_./-]{1,100}$'),
  produced_qty  integer CHECK (produced_qty IS NULL OR produced_qty BETWEEN 0 AND 1000000),
  scrap_qty     integer CHECK (scrap_qty IS NULL OR scrap_qty BETWEEN 0 AND 1000000),
  created_at    timestamptz NOT NULL,
  CHECK (planned_end IS NULL OR planned_start IS NULL OR planned_end >= planned_start),
  CHECK (status NOT IN ('released', 'closed') OR (released_by IS NOT NULL AND dispatch_ref IS NOT NULL)),
  CHECK ((status = 'closed') = (closed_by IS NOT NULL)),
  CHECK (status <> 'closed' OR produced_qty IS NOT NULL)
);

GRANT SELECT, INSERT ON prod_orders TO app_rw;
GRANT UPDATE (planned_start, planned_end, status, released_by, closed_by, dispatch_ref, produced_qty, scrap_qty) ON prod_orders TO app_rw;
