-- W51 Task 4: dzialania korygujace i zapobiegawcze (CAPA). Skutecznosc (verified_by) potwierdza czlowiek.
-- Jedno dzialanie na (niezgodnosc, rodzaj, tytul); brak DELETE.

CREATE TABLE qms_capa_actions (
  id          uuid PRIMARY KEY,
  nc_id       uuid NOT NULL REFERENCES qms_nonconformities (id),
  kind        text NOT NULL CHECK (kind IN ('corrective', 'preventive')),
  title       text NOT NULL CHECK (length(title) BETWEEN 1 AND 200),
  owner_ref   uuid NOT NULL,
  due_on      date NOT NULL,
  status      text NOT NULL DEFAULT 'planned' CHECK (status IN ('planned', 'in_progress', 'done', 'verified')),
  verified_by uuid,
  verified_on date,
  created_at  timestamptz NOT NULL,
  CHECK ((status = 'verified') = (verified_by IS NOT NULL)),
  CHECK ((verified_by IS NULL) = (verified_on IS NULL)),
  UNIQUE (nc_id, kind, title)
);

GRANT SELECT, INSERT ON qms_capa_actions TO app_rw;
GRANT UPDATE (status, verified_by, verified_on) ON qms_capa_actions TO app_rw;
