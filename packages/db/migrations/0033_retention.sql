-- M2-T13: polityki retencji logow. Tabele incidents i statutory_deadlines powstaly w 0016 (M1-T13),
-- tu tylko retencja. Numer 0033 przydzielony zadaniu (plan: 0211).
-- Minimum 6 miesiecy wymuszone na poziomie bazy (art. 12 AI Act, logi), nie tylko w aplikacji.
CREATE TABLE retention_policies (
  table_name text PRIMARY KEY CHECK (table_name ~ '^[a-z][a-z0-9_]{0,62}$'),
  min_months integer NOT NULL DEFAULT 6 CHECK (min_months >= 6),
  months     integer NOT NULL DEFAULT 6 CHECK (months >= min_months),
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- Logika incydentow (rejestracja, terminy) zapisuje do tabel z 0016; wczesniej mialy tylko SELECT.
GRANT INSERT, UPDATE ON incidents, statutory_deadlines TO app_rw;
GRANT SELECT, INSERT, UPDATE ON retention_policies TO app_rw;
