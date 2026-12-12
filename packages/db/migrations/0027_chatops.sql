-- M2-T07: mobilny portfel zatwierdzen (PWA Web Push + kod potwierdzenia + WebAuthn). ADR-0010.
-- Numer 0027 przydzielony zadaniu (plan: 0207). Brak tresci szkicow i brak PII:
-- kod potwierdzenia przechowujemy wylacznie jako HMAC (code_hash), a payload_hash to SHA-256 szkicu.

-- Subskrypcje Web Push urzadzen osoby. endpoint to techniczny adres uslugi push (nie dana osobowa osoby),
-- klucze (p256dh, auth) w jsonb.
CREATE TABLE push_subscriptions (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  person_id  uuid NOT NULL REFERENCES people (id),
  endpoint   text NOT NULL,
  keys       jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (endpoint)
);

CREATE INDEX push_subscriptions_person_idx ON push_subscriptions (person_id);

-- Jednorazowe kody potwierdzenia powiazane z payload_hash szkicu (waznosc 10 min, jedno uzycie).
CREATE TABLE approval_codes (
  code_hash     text PRIMARY KEY CHECK (code_hash ~ '^[0-9a-f]{64}$'),
  inbox_item_id uuid NOT NULL REFERENCES approvals (id),
  payload_hash  text NOT NULL CHECK (payload_hash ~ '^[0-9a-f]{64}$'),
  created_at    timestamptz NOT NULL DEFAULT now(),
  expires_at    timestamptz NOT NULL,
  used_at       timestamptz,
  CONSTRAINT approval_codes_expiry CHECK (expires_at > created_at)
);

CREATE INDEX approval_codes_item_idx ON approval_codes (inbox_item_id);

-- Poswiadczenia WebAuthn (drugi czynnik). credential_id to losowy identyfikator klucza, public_key to klucz publiczny.
CREATE TABLE webauthn_credentials (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  person_id     uuid NOT NULL REFERENCES people (id),
  credential_id text NOT NULL UNIQUE,
  public_key    bytea NOT NULL,
  counter       bigint NOT NULL DEFAULT 0 CHECK (counter >= 0),
  transports    jsonb NOT NULL DEFAULT '[]'::jsonb,
  created_at    timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX webauthn_credentials_person_idx ON webauthn_credentials (person_id);

GRANT SELECT, INSERT, DELETE ON push_subscriptions TO app_rw;
GRANT SELECT, INSERT, UPDATE ON approval_codes TO app_rw;
GRANT SELECT, INSERT, UPDATE ON webauthn_credentials TO app_rw;
