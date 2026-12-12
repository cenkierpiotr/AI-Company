-- W50 Task 4: strategia (cele OKR, rezultaty kluczowe). Brak danych osobowych (wlasciciel to uuid, bez nazwisk); wartosci to liczby calkowite bez jednostek.
-- Aktywacja i zamkniecie celu: decyzja czlowieka (logika serwisu); konwencja repo: bez RLS.

CREATE TABLE strategy_objectives (
  id          uuid PRIMARY KEY,
  period      text NOT NULL CHECK (period ~ '^\d{4}-Q[1-4]$'),
  title       text NOT NULL CHECK (length(title) BETWEEN 1 AND 200),
  status      text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'active', 'closed')),
  owner_ref   uuid,
  decided_by  uuid,
  decided_at  timestamptz,
  created_at  timestamptz NOT NULL,
  CHECK ((status = 'draft') = (decided_by IS NULL)),
  UNIQUE (period, title)
);

CREATE TABLE strategy_key_results (
  id            uuid PRIMARY KEY,
  objective_id  uuid NOT NULL REFERENCES strategy_objectives (id),
  title         text NOT NULL CHECK (length(title) BETWEEN 1 AND 200),
  target_value  bigint NOT NULL CHECK (target_value > 0),
  start_value   bigint NOT NULL DEFAULT 0 CHECK (start_value >= 0),
  current_value bigint NOT NULL DEFAULT 0 CHECK (current_value >= 0),
  updated_at    timestamptz NOT NULL,
  UNIQUE (objective_id, title)
);

GRANT SELECT, INSERT ON strategy_objectives, strategy_key_results TO app_rw;
GRANT UPDATE (status, decided_by, decided_at) ON strategy_objectives TO app_rw;
GRANT UPDATE (current_value, updated_at) ON strategy_key_results TO app_rw;
