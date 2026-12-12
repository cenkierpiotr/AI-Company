-- W9 Output Engine: webhooki WYCHODZACE. Rejestr subskrypcji (zdarzenie -> URL) i kolejka dostaw (outbox z DLQ).
-- Sekret podpisu NIE jest przechowywany (wyprowadzany z klucza ACOS_WEBHOOK_SIGNING_KEY i id subskrypcji).
-- Dostawa w trybie draft zostaje w statusie 'draft' (nic nie wychodzi). Aktywacje subskrypcji zatwierdza czlowiek inny niz autor.
-- Konwencja repo: bez RLS; DELETE/TRUNCATE odebrane (slad dostaw jest dowodem).

CREATE TABLE webhook_subscriptions (
  id          uuid PRIMARY KEY,
  event       text NOT NULL CHECK (event ~ '^(\*|[a-z][a-z0-9_]*(\.([a-z0-9_]+|\*))*)$' AND length(event) <= 120),
  url         text NOT NULL CHECK (url ~ '^https://' AND length(url) <= 500),
  status      text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'active', 'disabled')),
  created_by  uuid NOT NULL,
  approved_by uuid,
  created_at  timestamptz NOT NULL,
  approved_at timestamptz,
  CHECK (approved_by IS NULL OR approved_by <> created_by),
  CHECK ((approved_by IS NULL) = (approved_at IS NULL)),
  CHECK (status <> 'active' OR approved_by IS NOT NULL)
);
CREATE UNIQUE INDEX webhook_subscriptions_event_url_uq ON webhook_subscriptions (event, url) WHERE status <> 'disabled';

CREATE TABLE webhook_deliveries (
  id              uuid PRIMARY KEY,
  subscription_id uuid NOT NULL REFERENCES webhook_subscriptions (id),
  event           text NOT NULL CHECK (length(event) <= 120),
  event_id        text NOT NULL CHECK (length(event_id) BETWEEN 1 AND 200),
  body            text NOT NULL CHECK (length(body) <= 262144),
  status          text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'queued', 'delivered', 'dead')),
  attempts        integer NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  next_attempt_at timestamptz NOT NULL,
  last_error      text CHECK (last_error IS NULL OR length(last_error) <= 200),
  created_at      timestamptz NOT NULL,
  delivered_at    timestamptz,
  dead_at         timestamptz,
  UNIQUE (subscription_id, event_id),
  CHECK (status <> 'delivered' OR delivered_at IS NOT NULL),
  CHECK (status <> 'dead' OR dead_at IS NOT NULL)
);
CREATE INDEX webhook_deliveries_due_idx ON webhook_deliveries (next_attempt_at) WHERE status = 'queued';

GRANT SELECT, INSERT ON webhook_subscriptions, webhook_deliveries TO app_rw;
GRANT UPDATE (status, approved_by, approved_at) ON webhook_subscriptions TO app_rw;
GRANT UPDATE (status, attempts, next_attempt_at, last_error, delivered_at, dead_at) ON webhook_deliveries TO app_rw;
REVOKE DELETE, TRUNCATE ON webhook_subscriptions, webhook_deliveries FROM app_rw;
