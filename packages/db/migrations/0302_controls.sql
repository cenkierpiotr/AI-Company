-- W50 Task 8: katalog kontroli wewnetrznych (COSO). Wlasciciel to uuid osoby z org, bez danych osobowych.
-- Dubel (wlasciciel, tytul) jest niemozliwy. Brak DELETE: kontrole sie wycofuje (retired), nie kasuje.

CREATE TABLE controls (
  id          uuid PRIMARY KEY,
  title       text NOT NULL CHECK (length(title) BETWEEN 1 AND 200),
  objective   text NOT NULL CHECK (length(objective) BETWEEN 1 AND 500),
  owner_id    uuid NOT NULL,
  kind        text NOT NULL CHECK (kind IN ('preventive', 'detective', 'corrective')),
  frequency   text NOT NULL CHECK (frequency IN ('monthly', 'quarterly', 'annual')),
  status      text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'active', 'retired')),
  approved_by uuid,
  created_at  timestamptz NOT NULL,
  updated_at  timestamptz NOT NULL,
  CHECK (status = 'draft' OR approved_by IS NOT NULL)
);
CREATE UNIQUE INDEX controls_owner_title_uq ON controls (owner_id, lower(title));
CREATE INDEX controls_status_idx ON controls (status);

GRANT SELECT, INSERT ON controls TO app_rw;
GRANT UPDATE (status, approved_by, updated_at) ON controls TO app_rw;
