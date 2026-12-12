-- W47 Task 1: zgody kontaktu (dziennik tylko-dopisywany). Aktualny stan = najnowszy wpis (at, seq) dla (contact_id, purpose).
-- Wypis (granted = false) obowiazuje natychmiast; brak wpisu = brak zgody (fail closed).
CREATE TABLE crm_consents (
  seq         bigserial PRIMARY KEY,
  contact_id  uuid NOT NULL REFERENCES crm_contacts (id) ON DELETE CASCADE,
  purpose     text NOT NULL CHECK (purpose IN ('marketing', 'sales')),
  granted     boolean NOT NULL,
  at          timestamptz NOT NULL
);
CREATE INDEX crm_consents_latest_idx ON crm_consents (contact_id, purpose, at DESC, seq DESC);

GRANT SELECT, INSERT ON crm_consents TO app_rw;
GRANT USAGE ON SEQUENCE crm_consents_seq_seq TO app_rw;
GRANT DELETE ON crm_consents TO app_rw;
