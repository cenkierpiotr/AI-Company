-- OIC-T09: bramki zgodnosci kanalow (wypisania, zgody, okna godzin, limity, anty-BEC).
-- Odbiorca to zawsze referencja do pii_vault (recipient_ref), nigdy adres/numer. Kody to kody techniczne.
-- Brak DELETE dla app_rw: zwolnienie rezerwacji limitu to released_at, wycofanie zgody to revoked_at.

-- Polityka kanalu: wymog zgody, okno godzin kontaktu (minuty doby lokalnej odbiorcy) i limity.
CREATE TABLE channel_policies (
  channel              text PRIMARY KEY REFERENCES channels (code),
  consent_required     boolean NOT NULL DEFAULT false,
  window_start_min     smallint CHECK (window_start_min BETWEEN 0 AND 1439),
  window_end_min       smallint CHECK (window_end_min BETWEEN 1 AND 1440),
  rate_window_seconds  integer NOT NULL DEFAULT 3600 CHECK (rate_window_seconds > 0),
  per_recipient_max    integer NOT NULL DEFAULT 5 CHECK (per_recipient_max > 0),
  per_channel_max      integer NOT NULL DEFAULT 200 CHECK (per_channel_max > 0),
  updated_at           timestamptz NOT NULL DEFAULT now(),
  -- okno albo w calosci, albo wcale; bez zawijania przez polnoc
  CHECK ((window_start_min IS NULL) = (window_end_min IS NULL)),
  CHECK (window_start_min IS NULL OR window_start_min < window_end_min)
);

-- Rejestr wypisan; channel '*' oznacza wypisanie ze wszystkich kanalow.
CREATE TABLE channel_optouts (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  channel       text NOT NULL CHECK (channel = '*' OR channel ~ '^[a-z0-9][a-z0-9_-]{0,63}$'),
  recipient_ref uuid NOT NULL REFERENCES pii_vault (id),
  reason_code   text NOT NULL CHECK (reason_code ~ '^[a-z0-9_]{1,64}$'),
  created_at    timestamptz NOT NULL DEFAULT now(),
  UNIQUE (channel, recipient_ref)
);

-- Rejestr zgod i podstaw prawnych kontaktu.
CREATE TABLE channel_consents (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  channel       text NOT NULL REFERENCES channels (code),
  recipient_ref uuid NOT NULL REFERENCES pii_vault (id),
  basis         text NOT NULL CHECK (basis IN ('consent', 'contract', 'legitimate_interest')),
  granted_at    timestamptz NOT NULL DEFAULT now(),
  revoked_at    timestamptz,
  UNIQUE (channel, recipient_ref)
);

-- Dziennik rezerwacji limitu: licza sie wiersze bez released_at w oknie.
CREATE TABLE channel_send_log (
  id            bigserial PRIMARY KEY,
  channel       text NOT NULL REFERENCES channels (code),
  recipient_ref uuid NOT NULL REFERENCES pii_vault (id),
  sent_at       timestamptz NOT NULL DEFAULT now(),
  released_at   timestamptz
);
CREATE INDEX channel_send_log_channel_idx ON channel_send_log (channel, sent_at);
CREATE INDEX channel_send_log_recipient_idx ON channel_send_log (channel, recipient_ref, sent_at);

-- Anty-BEC: domeny zweryfikowane dla odbiorcy oraz potwierdzenia zmiany danych platniczych.
CREATE TABLE channel_verified_domains (
  recipient_ref uuid NOT NULL REFERENCES pii_vault (id),
  domain        text NOT NULL CHECK (domain ~ '^[a-z0-9]([a-z0-9.-]{0,251}[a-z0-9])?$'),
  verified_at   timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (recipient_ref, domain)
);

CREATE TABLE channel_payment_confirmations (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  recipient_ref uuid NOT NULL REFERENCES pii_vault (id),
  confirmed_by  uuid NOT NULL,
  confirmed_at  timestamptz NOT NULL DEFAULT now()
);

GRANT SELECT, INSERT, UPDATE ON channel_policies TO app_rw;
GRANT SELECT, INSERT, UPDATE ON channel_optouts TO app_rw;
GRANT SELECT, INSERT, UPDATE ON channel_consents TO app_rw;
GRANT SELECT, INSERT, UPDATE ON channel_send_log TO app_rw;
GRANT USAGE ON SEQUENCE channel_send_log_id_seq TO app_rw;
GRANT SELECT, INSERT, UPDATE ON channel_verified_domains TO app_rw;
GRANT SELECT, INSERT, UPDATE ON channel_payment_confirmations TO app_rw;
