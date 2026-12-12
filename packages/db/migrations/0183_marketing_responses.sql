-- W47 Task 7: wypisy (lista supresji), odpowiedzi na kampanie i ewidencja wyslanej partii (szkic w bramce).
CREATE TABLE marketing_unsubscribes (
  contact_id  uuid PRIMARY KEY REFERENCES crm_contacts (id) ON DELETE CASCADE,
  at          timestamptz NOT NULL
);

CREATE TABLE marketing_responses (
  id           bigserial PRIMARY KEY,
  campaign_id  uuid NOT NULL REFERENCES marketing_campaigns (id) ON DELETE CASCADE,
  contact_id   uuid NOT NULL REFERENCES crm_contacts (id) ON DELETE CASCADE,
  kind         text NOT NULL CHECK (kind IN ('open', 'click', 'reply', 'unsubscribe')),
  at           timestamptz NOT NULL,
  UNIQUE (campaign_id, contact_id, kind)
);

-- Jedna partia na kampanie: dispatch idempotentny (drugi raz nic nie tworzy).
CREATE TABLE marketing_dispatches (
  campaign_id  uuid PRIMARY KEY REFERENCES marketing_campaigns (id) ON DELETE CASCADE,
  batch_id     text NOT NULL CHECK (char_length(batch_id) BETWEEN 1 AND 200),
  recipients   integer NOT NULL CHECK (recipients >= 0),
  at           timestamptz NOT NULL
);

GRANT SELECT, INSERT, DELETE ON marketing_unsubscribes TO app_rw;
GRANT SELECT, INSERT, DELETE ON marketing_responses TO app_rw;
GRANT USAGE ON SEQUENCE marketing_responses_id_seq TO app_rw;
GRANT SELECT, INSERT ON marketing_dispatches TO app_rw;
