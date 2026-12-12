-- W50 Task 2: powiazanie ryzyk z DPIA, projektami i procesami (ref_id = uuid obiektu w innej domenie, bez FK miedzy domenami).
-- Jedno powiazanie na (ryzyko, rodzaj, obiekt): idempotencja. Tylko dopisywanie.

CREATE TABLE risk_links (
  risk_id    uuid NOT NULL REFERENCES risk_register (id),
  kind       text NOT NULL CHECK (kind IN ('dpia', 'project', 'process')),
  ref_id     uuid NOT NULL,
  created_at timestamptz NOT NULL,
  PRIMARY KEY (risk_id, kind, ref_id)
);
CREATE INDEX risk_links_ref_idx ON risk_links (kind, ref_id);

GRANT SELECT, INSERT ON risk_links TO app_rw;
