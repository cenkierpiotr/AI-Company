-- W50 Task 8: powiazanie kontroli z ryzykami (risk_register). Jedno powiazanie na pare; tylko dopisywanie.

CREATE TABLE control_risk_links (
  control_id uuid NOT NULL REFERENCES controls (id),
  risk_id    uuid NOT NULL REFERENCES risk_register (id),
  created_at timestamptz NOT NULL,
  PRIMARY KEY (control_id, risk_id)
);
CREATE INDEX control_risk_links_risk_idx ON control_risk_links (risk_id);

GRANT SELECT, INSERT ON control_risk_links TO app_rw;
