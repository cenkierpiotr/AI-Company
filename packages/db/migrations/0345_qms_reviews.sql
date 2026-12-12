-- W51 Task 4: przeglad zarzadzania (ISO 9001, pkt 9.3). Okres RRRR-H1/H2; zatwierdza wylacznie czlowiek.
-- Liczniki to migawka z chwili propozycji (bez danych osobowych).

CREATE TABLE qms_reviews (
  id              uuid PRIMARY KEY,
  period          text NOT NULL CHECK (period ~ '^[0-9]{4}-H[12]$'),
  status          text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'proposed', 'approved')),
  open_nc_count   integer NOT NULL DEFAULT 0 CHECK (open_nc_count >= 0),
  open_capa_count integer NOT NULL DEFAULT 0 CHECK (open_capa_count >= 0),
  approved_by     uuid,
  approved_at     timestamptz,
  created_at      timestamptz NOT NULL,
  CHECK ((status = 'approved') = (approved_by IS NOT NULL)),
  CHECK ((approved_by IS NULL) = (approved_at IS NULL)),
  UNIQUE (period)
);

GRANT SELECT, INSERT ON qms_reviews TO app_rw;
GRANT UPDATE (status, open_nc_count, open_capa_count, approved_by, approved_at) ON qms_reviews TO app_rw;
