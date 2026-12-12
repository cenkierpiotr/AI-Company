-- M3-T01: ustawienia trybu konektorow (draft/execute dla out, read dla in).
-- Numer 0039 zarezerwowany dla H2. Domyslnie draft; w M3 zaden konektor out nie ma sciezki execute
-- (egzekwuje SDK.assertMode oraz bramka compliance_gates.execute_allowed z M4-T01).
-- Zmiana tylko admin (warstwa aplikacji) i kazda zmiana ma wpis w audit_log.
-- reason_code to kod techniczny, nie wolny tekst: zadnych danych osobowych w tej tabeli.
CREATE TABLE connector_settings (
  connector   text PRIMARY KEY CHECK (connector ~ '^[a-z0-9][a-z0-9_-]{0,63}$'),
  direction   text NOT NULL CHECK (direction IN ('in', 'out')),
  mode        text NOT NULL DEFAULT 'draft' CHECK (mode IN ('read', 'draft', 'execute')),
  changed_by  uuid REFERENCES people (id),
  changed_at  timestamptz NOT NULL DEFAULT now(),
  reason_code text CHECK (reason_code ~ '^[a-z0-9_]{1,64}$'),
  CHECK (
    (direction = 'in' AND mode = 'read')
    OR (direction = 'out' AND mode IN ('draft', 'execute'))
  )
);

GRANT SELECT, INSERT, UPDATE ON connector_settings TO app_rw;
