-- W51 Task 7: potwierdzenia zapoznania sie z wersja polityki. Pracownik tylko jako odnosnik uuid.
-- Potwierdza wylacznie sam pracownik (kod wymusza zgodnosc z tozsamoscia). Jedno potwierdzenie na (wersja, pracownik); brak UPDATE i DELETE.

CREATE TABLE pol_acknowledgements (
  id              uuid PRIMARY KEY,
  version_id      uuid NOT NULL REFERENCES pol_versions (id),
  employee_ref    uuid NOT NULL,
  acknowledged_on date NOT NULL,
  created_at      timestamptz NOT NULL,
  UNIQUE (version_id, employee_ref)
);

GRANT SELECT, INSERT ON pol_acknowledgements TO app_rw;
