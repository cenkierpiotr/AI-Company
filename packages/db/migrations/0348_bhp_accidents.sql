-- W51 Task 6: BHP, wypadki i zdarzenia potencjalnie wypadkowe. Dane osobowe poszkodowanego tylko jako
-- pseudonimowy odnosnik uuid (person_ref); opis zdarzenia nie jest przechowywany. Retencja RODO: retention_until.
-- Zamkniecie postepowania (closed_by) tylko czlowiek. Jedno zdarzenie na (osoba, dzien, kategoria); brak DELETE.

CREATE TABLE bhp_accidents (
  id              uuid PRIMARY KEY,
  person_ref      uuid NOT NULL,
  occurred_on     date NOT NULL,
  category        text NOT NULL CHECK (category IN ('fall', 'machinery', 'chemical', 'ergonomic', 'traffic', 'other')),
  severity        text NOT NULL CHECK (severity IN ('near_miss', 'minor', 'serious', 'fatal')),
  status          text NOT NULL DEFAULT 'reported' CHECK (status IN ('reported', 'investigating', 'closed')),
  retention_until date NOT NULL,
  closed_by       uuid,
  closed_at       timestamptz,
  created_at      timestamptz NOT NULL,
  CHECK ((status = 'closed') = (closed_by IS NOT NULL)),
  CHECK ((closed_by IS NULL) = (closed_at IS NULL)),
  CHECK (retention_until > occurred_on),
  UNIQUE (person_ref, occurred_on, category)
);

GRANT SELECT, INSERT ON bhp_accidents TO app_rw;
GRANT UPDATE (status, closed_by, closed_at) ON bhp_accidents TO app_rw;
