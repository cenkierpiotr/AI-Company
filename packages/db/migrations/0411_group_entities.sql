-- W53 Task 7: grupa kapitalowa. Rejestr spolek (kod, nazwa, spolka nadrzedna, udzial w procentach). Spolka nadrzedna musi istniec
-- wczesniej (brak cykli). Nazwy spolek to dane firmowe, nie osobowe.

CREATE TABLE group_entities (
  id            uuid PRIMARY KEY,
  code          text NOT NULL UNIQUE CHECK (code ~ '^[A-Z0-9-]{2,20}$'),
  name          text NOT NULL CHECK (length(name) BETWEEN 1 AND 200),
  parent_id     uuid REFERENCES group_entities (id),
  ownership_pct integer NOT NULL CHECK (ownership_pct BETWEEN 0 AND 100),
  status        text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'dormant')),
  created_at    timestamptz NOT NULL,
  CHECK (parent_id IS NULL OR parent_id <> id)
);

GRANT SELECT, INSERT ON group_entities TO app_rw;
GRANT UPDATE (status) ON group_entities TO app_rw;
