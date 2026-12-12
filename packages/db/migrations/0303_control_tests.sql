-- W50 Task 8: testy skutecznosci kontroli. Tylko dopisywanie (historia testow jest dowodem). evidence_ref = odnosnik do dowodu (id dokumentu), nie tresc.

CREATE TABLE control_tests (
  id           uuid PRIMARY KEY,
  control_id   uuid NOT NULL REFERENCES controls (id),
  result       text NOT NULL CHECK (result IN ('effective', 'partial', 'ineffective')),
  tested_by    uuid NOT NULL,
  tested_at    timestamptz NOT NULL,
  evidence_ref text CHECK (evidence_ref IS NULL OR length(evidence_ref) BETWEEN 1 AND 200)
);
CREATE INDEX control_tests_control_idx ON control_tests (control_id, tested_at DESC);

GRANT SELECT, INSERT ON control_tests TO app_rw;
