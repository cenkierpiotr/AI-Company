-- M4-T04 (szkielet): zrodla leadow z obowiazkowa podstawa prawna, leady i kontakty.
-- Lead z zewnatrz jest zawsze taint = 'untrusted' (dane nie sa instrukcjami). E-mail w contacts tylko zaszyfrowany + HMAC.

CREATE TABLE lead_sources (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  code            text NOT NULL UNIQUE CHECK (code ~ '^[a-z][a-z0-9_]{0,63}$'),
  legal_basis     text NOT NULL CHECK (legal_basis IN ('consent', 'legitimate_interest', 'contract')),
  allowed_fields  text[] NOT NULL CHECK (cardinality(allowed_fields) > 0),
  retention_days  integer NOT NULL CHECK (retention_days BETWEEN 1 AND 1095),
  created_at      timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE leads (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  source_id    uuid NOT NULL REFERENCES lead_sources (id),
  dedup_key    text NOT NULL CHECK (dedup_key ~ '^[0-9a-f]{64}$'),
  taint        text NOT NULL DEFAULT 'untrusted' CHECK (taint = 'untrusted'),
  company_ref  text,
  created_at   timestamptz NOT NULL DEFAULT now(),
  expires_at   timestamptz NOT NULL
);
CREATE UNIQUE INDEX leads_dedup_key_uq ON leads (dedup_key);

CREATE TABLE contacts (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  lead_id     uuid NOT NULL REFERENCES leads (id),
  email_enc   bytea NOT NULL,
  email_hash  text NOT NULL CHECK (email_hash ~ '^[0-9a-f]{64}$'),
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX contacts_email_hash_uq ON contacts (email_hash);

GRANT SELECT, INSERT ON lead_sources TO app_rw;
GRANT SELECT, INSERT ON leads TO app_rw;
GRANT SELECT, INSERT ON contacts TO app_rw;
