-- W51 Task 6: szkolenia BHP. Pracownik tylko jako odnosnik uuid; wazne do valid_until (wylicza kod z rodzaju).
-- Jedno szkolenie na (osoba, rodzaj, dzien ukonczenia); brak UPDATE i DELETE.

CREATE TABLE bhp_trainings (
  id           uuid PRIMARY KEY,
  person_ref   uuid NOT NULL,
  kind         text NOT NULL CHECK (kind IN ('initial', 'periodic', 'fire', 'first_aid')),
  completed_on date NOT NULL,
  valid_until  date NOT NULL,
  created_at   timestamptz NOT NULL,
  CHECK (valid_until > completed_on),
  UNIQUE (person_ref, kind, completed_on)
);

GRANT SELECT, INSERT ON bhp_trainings TO app_rw;
