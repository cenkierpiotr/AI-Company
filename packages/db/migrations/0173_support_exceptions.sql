-- W47 Obsluga klienta: wyjatki od standardu (approval intent.support.exception) i szkice odpowiedzi (nigdy nie wysylane przez agenta).
-- Zadna kolumna nie niesie tresci jawnej: tresc szkicu jako bytea, rodzaj wyjatku jako kod z CHECK.

CREATE TABLE support_exceptions (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  ticket_id   uuid NOT NULL REFERENCES support_tickets (id),
  kind        text NOT NULL CHECK (kind IN ('extended_return', 'free_replacement', 'goodwill_gesture', 'deadline_extension')),
  status      text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected')),
  proposed_by uuid NOT NULL,
  decided_by  uuid,
  decided_at  timestamptz,
  created_at  timestamptz NOT NULL,
  CHECK ((status = 'pending') = (decided_at IS NULL)),
  CHECK ((decided_by IS NULL) = (decided_at IS NULL))
);
CREATE INDEX support_exceptions_ticket_idx ON support_exceptions (ticket_id);

CREATE TABLE support_reply_drafts (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  ticket_id  uuid NOT NULL REFERENCES support_tickets (id),
  content    bytea NOT NULL,
  status     text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'approved', 'rejected')),
  created_at timestamptz NOT NULL
);
CREATE INDEX support_reply_drafts_ticket_idx ON support_reply_drafts (ticket_id);

GRANT SELECT, INSERT ON support_exceptions TO app_rw;
GRANT UPDATE (status, decided_by, decided_at) ON support_exceptions TO app_rw;
GRANT SELECT, INSERT ON support_reply_drafts TO app_rw;
GRANT UPDATE (status) ON support_reply_drafts TO app_rw;
