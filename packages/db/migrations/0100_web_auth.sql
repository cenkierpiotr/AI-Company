-- M1-T07: uwierzytelnianie UI. Numer 0100 jest poza zakresem 0101-0107 zarezerwowanym dla innych zadań M1.
-- Hasło wyłącznie jako hash argon2id (PHC). oidc_subject rezerwuje miejsce na opcjonalne OIDC (adapter w przyszłości).
ALTER TABLE user_accounts
  ADD COLUMN password_hash text,
  ADD COLUMN oidc_subject  text UNIQUE;

-- Sesje UI: w bazie wyłącznie sha256 tokenu (token opaque trafia tylko do cookie), bez danych o kliencie.
CREATE TABLE user_sessions (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  token_hash   bytea NOT NULL UNIQUE,
  account_id   uuid NOT NULL REFERENCES user_accounts (id) ON DELETE CASCADE,
  csrf_token   text NOT NULL,
  created_at   timestamptz NOT NULL,
  last_seen_at timestamptz NOT NULL,
  expires_at   timestamptz NOT NULL,
  revoked_at   timestamptz
);

CREATE INDEX user_sessions_account_idx ON user_sessions (account_id) WHERE revoked_at IS NULL;
