-- W51 Task 6: wskazniki ESG (E srodowisko, S spoleczne, G ladu korporacyjny) za rok. Wartosc bez jednostek (liczba calkowita).
-- Publikacja (published_by) tylko czlowiek; opublikowany wskaznik jest niezmienny. Jeden wskaznik na (kod, okres).

CREATE TABLE esg_indicators (
  id           uuid PRIMARY KEY,
  code         text NOT NULL CHECK (code ~ '^[ESG][0-9]{1,2}$'),
  pillar       text NOT NULL CHECK (pillar IN ('environmental', 'social', 'governance')),
  name         text NOT NULL CHECK (length(name) BETWEEN 1 AND 200),
  period       text NOT NULL CHECK (period ~ '^[0-9]{4}$'),
  value        integer NOT NULL CHECK (value >= 0),
  status       text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'published')),
  published_by uuid,
  published_at timestamptz,
  created_at   timestamptz NOT NULL,
  CHECK ((status = 'published') = (published_by IS NOT NULL)),
  CHECK ((published_by IS NULL) = (published_at IS NULL)),
  CHECK ((pillar = 'environmental') = (code LIKE 'E%')),
  CHECK ((pillar = 'social') = (code LIKE 'S%')),
  UNIQUE (code, period)
);

GRANT SELECT, INSERT ON esg_indicators TO app_rw;
GRANT UPDATE (value, status, published_by, published_at) ON esg_indicators TO app_rw;
