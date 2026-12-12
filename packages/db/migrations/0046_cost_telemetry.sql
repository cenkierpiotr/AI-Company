-- M3-T12: telemetria kosztow i pomiar bazowy czasu czlowieka (dane do bramki ekonomii).
-- Bez danych osobowych: invoice_ref to kod pozycji z pomiaru, person to pseudonim (kod), nie imie i nazwisko.
-- Kwoty w groszach (PLN). process_metrics jest zbiorcza per faktura, bez kolumny osoby decydujacej.

CREATE TABLE manual_baseline (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  invoice_ref  text NOT NULL CHECK (invoice_ref ~ '^[A-Za-z0-9_./-]{1,64}$'),
  started_at   timestamptz NOT NULL,
  finished_at  timestamptz NOT NULL,
  person       text NOT NULL CHECK (person ~ '^[A-Za-z0-9_-]{1,16}$'),
  steps        jsonb NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(steps) = 'array'),
  created_at   timestamptz NOT NULL DEFAULT now(),
  CHECK (finished_at > started_at),
  UNIQUE (invoice_ref, person, started_at)
);

CREATE TABLE process_metrics (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  invoice_id        uuid NOT NULL UNIQUE,
  tokens_in         bigint NOT NULL DEFAULT 0 CHECK (tokens_in >= 0),
  tokens_out        bigint NOT NULL DEFAULT 0 CHECK (tokens_out >= 0),
  token_cost_minor  bigint NOT NULL DEFAULT 0 CHECK (token_cost_minor >= 0),
  infra_cost_minor  bigint NOT NULL DEFAULT 0 CHECK (infra_cost_minor >= 0),
  human_seconds     integer NOT NULL DEFAULT 0 CHECK (human_seconds >= 0),
  decisions         integer NOT NULL DEFAULT 0 CHECK (decisions >= 0),
  edited            boolean NOT NULL DEFAULT false,
  recorded_at       timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX process_metrics_recorded_idx ON process_metrics (recorded_at);

GRANT SELECT, INSERT ON manual_baseline TO app_rw;
GRANT SELECT, INSERT ON process_metrics TO app_rw;
GRANT UPDATE (tokens_in, tokens_out, token_cost_minor, infra_cost_minor, human_seconds, decisions, edited) ON process_metrics TO app_rw;
