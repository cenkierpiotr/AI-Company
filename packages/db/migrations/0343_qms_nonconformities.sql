-- W51 Task 4: system jakosci ISO 9001, niezgodnosci. Bez danych osobowych: wlasciciel to odnosnik uuid.
-- Jedna niezgodnosc na (rodzaj, tytul). Zamkniecie (closed_by) wymaga czlowieka; brak DELETE.

CREATE TABLE qms_nonconformities (
  id         uuid PRIMARY KEY,
  kind       text NOT NULL CHECK (kind IN ('process', 'product', 'supplier', 'audit')),
  title      text NOT NULL CHECK (length(title) BETWEEN 1 AND 200),
  severity   text NOT NULL CHECK (severity IN ('minor', 'major', 'critical')),
  owner_ref  uuid NOT NULL,
  status     text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'analysis', 'closed')),
  closed_by  uuid,
  closed_at  timestamptz,
  created_at timestamptz NOT NULL,
  CHECK ((status = 'closed') = (closed_by IS NOT NULL)),
  CHECK ((closed_by IS NULL) = (closed_at IS NULL)),
  UNIQUE (kind, title)
);

GRANT SELECT, INSERT ON qms_nonconformities TO app_rw;
GRANT UPDATE (status, closed_by, closed_at) ON qms_nonconformities TO app_rw;
