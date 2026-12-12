-- W51 Task 3: rejestr aktywow ISMS (ISO 27001, A.5.9). Bez danych osobowych: wlasciciel to odnosnik uuid.
-- Jedno aktywo na (rodzaj, nazwa). Wycofanie to zmiana statusu (brak DELETE), klasyfikacje zmienia kod (obnizenie tylko czlowiek).

CREATE TABLE isms_assets (
  id             uuid PRIMARY KEY,
  kind           text NOT NULL CHECK (kind IN ('information', 'application', 'hardware', 'service', 'facility')),
  title          text NOT NULL CHECK (length(title) BETWEEN 1 AND 200),
  owner_ref      uuid NOT NULL,
  classification text NOT NULL CHECK (classification IN ('public', 'internal', 'confidential', 'restricted')),
  status         text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'retired')),
  retired_by     uuid,
  retired_at     timestamptz,
  created_at     timestamptz NOT NULL,
  CHECK ((status = 'retired') = (retired_by IS NOT NULL)),
  CHECK ((retired_by IS NULL) = (retired_at IS NULL)),
  UNIQUE (kind, title)
);

GRANT SELECT, INSERT ON isms_assets TO app_rw;
GRANT UPDATE (classification, status, retired_by, retired_at) ON isms_assets TO app_rw;
