-- W47 Task 7: marketing. Kampania i migawka odbiorcow (same identyfikatory kontaktow CRM, zero danych osobowych).
-- Usuniecie kontaktu w CRM (RODO) kasuje jego wiersze odbiorcow (ON DELETE CASCADE).
CREATE TABLE marketing_campaigns (
  id                 uuid PRIMARY KEY,
  name               text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 200),
  subject            text NOT NULL CHECK (char_length(subject) BETWEEN 1 AND 300),
  body               text NOT NULL CHECK (char_length(body) BETWEEN 1 AND 20000),
  -- draft -> awaiting_approval (zatwierdzenie czlowieka, intent campaign.send) -> approved -> dispatched (szkic partii w bramce); rejected.
  status             text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'awaiting_approval', 'approved', 'rejected', 'dispatched')),
  compliance_status  text NOT NULL DEFAULT 'unchecked' CHECK (compliance_status IN ('unchecked', 'passed', 'failed')),
  send_at            timestamptz,
  decided_by         uuid,
  decided_at         timestamptz,
  created_at         timestamptz NOT NULL,
  CHECK ((decided_by IS NULL) = (decided_at IS NULL))
);

CREATE TABLE marketing_audience (
  campaign_id  uuid NOT NULL REFERENCES marketing_campaigns (id) ON DELETE CASCADE,
  contact_id   uuid NOT NULL REFERENCES crm_contacts (id) ON DELETE CASCADE,
  PRIMARY KEY (campaign_id, contact_id)
);
CREATE INDEX marketing_audience_contact_idx ON marketing_audience (contact_id);

GRANT SELECT, INSERT ON marketing_campaigns TO app_rw;
GRANT UPDATE (status, compliance_status, send_at, decided_by, decided_at, subject, body) ON marketing_campaigns TO app_rw;
GRANT SELECT, INSERT, DELETE ON marketing_audience TO app_rw;
