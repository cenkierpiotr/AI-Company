-- Rejestr odmow usuniecia danych (art. 17 ust. 3 lit. b RODO: obowiazek prawny retencji). Kazda odmowa lub
-- czesciowa odmowa zostawia niezmienny slad: czyje dane (referencja, nie dane osobowe), jaka klasa retencji,
-- podstawa prawna i do kiedy dane musza byc zachowane. Dziennik tylko dopisywany (dowod rozliczalnosci).
-- Nowy prefiks tabel `erasure_`: 0451 obejmuje tylko starsze prefiksy, wiec REVOKE jest tutaj jawny.
CREATE TABLE erasure_refusals (
  id              uuid PRIMARY KEY,
  subject_ref     text NOT NULL CHECK (length(subject_ref) BETWEEN 1 AND 200),
  data_category   text NOT NULL CHECK (data_category ~ '^[a-z][a-z0-9_.]{0,79}$'),
  retention_class text NOT NULL CHECK (retention_class ~ '^[a-z][a-z0-9_]{0,59}$'),
  legal_basis     text NOT NULL CHECK (length(legal_basis) BETWEEN 1 AND 300),
  retained_until  timestamptz NOT NULL,
  decision        text NOT NULL CHECK (decision IN ('refused', 'partial')),
  reason          text NOT NULL CHECK (length(reason) BETWEEN 1 AND 500),
  decided_by      uuid NOT NULL,
  created_at      timestamptz NOT NULL
);
CREATE INDEX erasure_refusals_subject_idx ON erasure_refusals (subject_ref, created_at);
CREATE INDEX erasure_refusals_until_idx ON erasure_refusals (retained_until);

GRANT SELECT, INSERT ON erasure_refusals TO app_rw;
REVOKE UPDATE, DELETE, TRUNCATE ON erasure_refusals FROM app_rw;
