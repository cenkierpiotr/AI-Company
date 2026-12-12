-- M4-T01: bramki zgodnosci przed pierwsza realna wysylka e-mail (fail closed).
-- Jeden wiersz na bramke. Domyslnie wszystko zamkniete; zmiany robi wylacznie admin, kazda z wpisem w audit_log.
-- Mapa execute (kanal -> bool) jest jawna: brak klucza = zablokowane.

CREATE TABLE compliance_gates (
  id                 smallint PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  dpia               text NOT NULL DEFAULT 'pending' CHECK (dpia IN ('pending', 'approved')),
  dpa_signed_at      timestamptz,
  execute_allowed    jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(execute_allowed) = 'object'),
  updated_by         text,
  updated_at         timestamptz NOT NULL DEFAULT now()
);

INSERT INTO compliance_gates (id) VALUES (1);

GRANT SELECT, UPDATE ON compliance_gates TO app_rw;
