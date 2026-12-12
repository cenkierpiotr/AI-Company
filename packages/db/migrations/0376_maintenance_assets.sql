-- W52 Task 4: utrzymanie ruchu, czesc 1 (aktywa i plany przegladow). Kody referencyjne, bez cen, walut i danych osobowych.
-- Aktywo idempotentne po `ref`; plan przegladow ma czestotliwosc w dniach i najblizszy termin. Bez RLS, bez DELETE.

CREATE TABLE maint_assets (
  id         uuid PRIMARY KEY,
  ref        text NOT NULL UNIQUE CHECK (ref ~ '^[A-Za-z0-9:_./-]{1,100}$'),
  kind       text NOT NULL CHECK (kind IN ('machine', 'vehicle', 'building', 'tool')),
  created_at timestamptz NOT NULL
);

CREATE TABLE maint_inspection_plans (
  id           uuid PRIMARY KEY,
  ref          text NOT NULL UNIQUE CHECK (ref ~ '^[A-Za-z0-9:_./-]{1,100}$'),
  asset_id     uuid NOT NULL REFERENCES maint_assets (id),
  cadence_days integer NOT NULL CHECK (cadence_days BETWEEN 1 AND 3650),
  next_due     date NOT NULL,
  last_done    date,
  created_at   timestamptz NOT NULL
);

GRANT SELECT, INSERT ON maint_assets, maint_inspection_plans TO app_rw;
GRANT UPDATE (next_due, last_done) ON maint_inspection_plans TO app_rw;
