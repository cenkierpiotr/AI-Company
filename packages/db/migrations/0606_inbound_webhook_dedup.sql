-- ADR-0030: dedup webhookow przychodzacych (K2) po (route, event_id) z TTL. Bez tresci zdarzen i danych osobowych.
-- Zwolnienie rezerwacji = UPDATE expires_at (app_rw nie ma DELETE); wygasle wiersze sprzata okresowy job operatora.
CREATE TABLE inbound_webhook_dedup (
  route      text NOT NULL CHECK (length(route) BETWEEN 1 AND 120),
  event_id   text NOT NULL CHECK (length(event_id) BETWEEN 1 AND 400),
  seen_at    timestamptz NOT NULL,
  expires_at timestamptz NOT NULL,
  PRIMARY KEY (route, event_id)
);
CREATE INDEX inbound_webhook_dedup_expires_idx ON inbound_webhook_dedup (expires_at);

GRANT SELECT, INSERT ON inbound_webhook_dedup TO app_rw;
GRANT UPDATE (seen_at, expires_at) ON inbound_webhook_dedup TO app_rw;
