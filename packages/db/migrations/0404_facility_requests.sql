-- W53 Task 4: nieruchomosci i biuro. Zgloszenia serwisowe (usterki, sprzatanie, ochrona). Idempotencja po ref (np. numer zgloszenia).
-- Opis to tekst techniczny bez danych osobowych; zglaszajacy jako uuid.

CREATE TABLE facility_requests (
  id          uuid PRIMARY KEY,
  ref         text NOT NULL UNIQUE CHECK (length(ref) BETWEEN 1 AND 100),
  site        text NOT NULL CHECK (length(site) BETWEEN 1 AND 200),
  category    text NOT NULL CHECK (category IN ('maintenance', 'cleaning', 'security', 'it', 'other')),
  description text NOT NULL CHECK (length(description) BETWEEN 1 AND 2000),
  status      text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'in_progress', 'done', 'cancelled')),
  reported_by uuid NOT NULL,
  closed_by   uuid,
  created_at  timestamptz NOT NULL,
  closed_at   timestamptz,
  CHECK ((status IN ('done', 'cancelled')) = (closed_at IS NOT NULL)),
  CHECK ((closed_at IS NULL) = (closed_by IS NULL))
);
CREATE INDEX facility_requests_open_idx ON facility_requests (created_at) WHERE status IN ('open', 'in_progress');

GRANT SELECT, INSERT ON facility_requests TO app_rw;
GRANT UPDATE (status, closed_by, closed_at) ON facility_requests TO app_rw;
