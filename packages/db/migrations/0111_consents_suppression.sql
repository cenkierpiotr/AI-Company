-- M4-T02: zgody i lista wykluczen (suppression). Adres e-mail nigdy jawnie: tylko HMAC-SHA256 znormalizowanego adresu
-- (male litery, bez aliasu +tag). Klucz HMAC zyje w SecretStore, nie w bazie.

CREATE TABLE consents (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  email_hash    text NOT NULL CHECK (email_hash ~ '^[0-9a-f]{64}$'),
  purpose       text NOT NULL CHECK (purpose ~ '^[a-z][a-z0-9_]{0,63}$'),
  evidence_ref  text NOT NULL CHECK (evidence_ref ~ '^[A-Za-z0-9_.:/-]{1,200}$'),
  granted_at    timestamptz NOT NULL DEFAULT now(),
  withdrawn_at  timestamptz,
  CHECK (withdrawn_at IS NULL OR withdrawn_at >= granted_at)
);
CREATE UNIQUE INDEX consents_active_uq ON consents (email_hash, purpose) WHERE withdrawn_at IS NULL;

CREATE TABLE suppression_list (
  email_hash   text PRIMARY KEY CHECK (email_hash ~ '^[0-9a-f]{64}$'),
  reason_code  text NOT NULL CHECK (reason_code IN ('unsubscribe', 'stop_reply', 'bounce', 'complaint', 'manual')),
  added_at     timestamptz NOT NULL DEFAULT now()
);

GRANT SELECT, INSERT ON consents TO app_rw;
GRANT UPDATE (withdrawn_at) ON consents TO app_rw;
GRANT SELECT, INSERT ON suppression_list TO app_rw;
