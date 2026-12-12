-- W47 Task 1: CRM i sprzedaz. Dane osobowe kontaktu leza wylacznie w pii_vault (pii_ref), tu tylko referencje i kody.
-- subject_id = podmiot danych (RODO); kasowanie podmiotu usuwa kontakt, zgody i oferty (ON DELETE CASCADE).
CREATE TABLE crm_companies (
  id          uuid PRIMARY KEY,
  name        text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 200),
  nip_hash    text CHECK (nip_hash ~ '^[0-9a-f]{64}$'),
  created_at  timestamptz NOT NULL,
  UNIQUE (nip_hash)
);

CREATE TABLE crm_contacts (
  id          uuid PRIMARY KEY,
  company_id  uuid NOT NULL REFERENCES crm_companies (id),
  subject_id  uuid NOT NULL,
  pii_ref     uuid NOT NULL REFERENCES pii_vault (id),
  created_at  timestamptz NOT NULL,
  UNIQUE (company_id, subject_id)
);
CREATE INDEX crm_contacts_subject_idx ON crm_contacts (subject_id);

CREATE TABLE crm_deals (
  id               uuid PRIMARY KEY,
  company_id       uuid NOT NULL REFERENCES crm_companies (id),
  contact_id       uuid NOT NULL REFERENCES crm_contacts (id) ON DELETE CASCADE,
  stage            text NOT NULL DEFAULT 'new' CHECK (stage IN ('new', 'qualified', 'offer_drafted', 'offer_approved', 'won', 'lost')),
  idempotency_key  text NOT NULL CHECK (char_length(idempotency_key) BETWEEN 1 AND 200),
  created_at       timestamptz NOT NULL,
  UNIQUE (idempotency_key)
);

CREATE TABLE crm_offer_drafts (
  id           uuid PRIMARY KEY,
  deal_id      uuid NOT NULL REFERENCES crm_deals (id) ON DELETE CASCADE,
  body         text NOT NULL CHECK (char_length(body) BETWEEN 1 AND 20000),
  -- draft: szkic; awaiting_approval: w skrzynce decyzji; approved/rejected: decyzja czlowieka; mail_drafted: szkic maila w bramce email-out (nigdy wysylka).
  status       text NOT NULL DEFAULT 'awaiting_approval' CHECK (status IN ('draft', 'awaiting_approval', 'approved', 'rejected', 'mail_drafted')),
  decided_by   uuid,
  decided_at   timestamptz,
  created_at   timestamptz NOT NULL,
  CHECK ((decided_by IS NULL) = (decided_at IS NULL))
);
CREATE UNIQUE INDEX crm_offer_drafts_open_idx ON crm_offer_drafts (deal_id) WHERE status IN ('draft', 'awaiting_approval', 'approved');

GRANT SELECT, INSERT ON crm_companies TO app_rw;
GRANT SELECT, INSERT, DELETE ON crm_contacts TO app_rw;
GRANT SELECT, INSERT, DELETE ON crm_deals TO app_rw;
GRANT UPDATE (stage) ON crm_deals TO app_rw;
GRANT SELECT, INSERT ON crm_offer_drafts TO app_rw;
GRANT UPDATE (status, decided_by, decided_at) ON crm_offer_drafts TO app_rw;
