-- W47 Obsluga klienta: zgloszenia wsparcia. Idempotencja po external_id (to samo zgloszenie dwa razy = jeden wiersz).
-- Dane osobowe nie leza w kolumnach tekstowych: nadawca tylko jako skrot SHA-256, temat i tresc jako bytea (zaszyfrowane przez wywolujacego).
-- Konwencja repo: bez RLS (uprawnienia kolumnowe dla app_rw).

CREATE TABLE support_tickets (
  id                    uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  external_id           text NOT NULL UNIQUE CHECK (external_id ~ '^[A-Za-z0-9:_.@-]{1,200}$'),
  channel               text NOT NULL CHECK (channel IN ('email', 'sms')),
  from_hash             text NOT NULL CHECK (from_hash ~ '^[0-9a-f]{64}$'),
  subject               bytea NOT NULL,
  body                  bytea NOT NULL,
  order_ref             text CHECK (order_ref IS NULL OR order_ref ~ '^[A-Za-z0-9:_./-]{1,100}$'),
  category              text NOT NULL DEFAULT 'other' CHECK (category IN ('complaint', 'return', 'question', 'other')),
  priority              text NOT NULL DEFAULT 'normal' CHECK (priority IN ('low', 'normal', 'high', 'urgent')),
  status                text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'escalated', 'resolved')),
  sla_due_at            timestamptz NOT NULL,
  escalated_reason      text CHECK (escalated_reason IS NULL OR escalated_reason ~ '^[A-Z0-9_]{1,64}$'),
  complaint_ref         text CHECK (complaint_ref IS NULL OR complaint_ref ~ '^[A-Za-z0-9:_./-]{1,100}$'),
  correction_draft_ref  text CHECK (correction_draft_ref IS NULL OR correction_draft_ref ~ '^[A-Za-z0-9:_./-]{1,100}$'),
  created_at            timestamptz NOT NULL,
  updated_at            timestamptz NOT NULL,
  resolved_by           uuid,
  resolved_at           timestamptz,
  CHECK ((status = 'resolved') = (resolved_at IS NOT NULL)),
  CHECK ((resolved_by IS NULL) = (resolved_at IS NULL))
);
CREATE INDEX support_tickets_open_idx ON support_tickets (status, sla_due_at) WHERE status <> 'resolved';

GRANT SELECT, INSERT ON support_tickets TO app_rw;
GRANT UPDATE (category, priority, status, sla_due_at, escalated_reason, complaint_ref, correction_draft_ref, updated_at, resolved_by, resolved_at) ON support_tickets TO app_rw;
