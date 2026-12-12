-- W49 change-mgmt: plan komunikacji zmiany i pomiar adopcji.
-- Agent tworzy tylko szkice (draft); zatwierdza czlowiek (approved_by); wysylka (sent_at) tylko po zatwierdzeniu, przez port.

CREATE TABLE cm_comm_items (
  id            uuid PRIMARY KEY,
  initiative_id uuid NOT NULL REFERENCES cm_initiatives (id),
  group_name    text NOT NULL CHECK (length(group_name) BETWEEN 1 AND 120),
  message       text NOT NULL CHECK (length(message) BETWEEN 1 AND 2000),
  channel       text NOT NULL CHECK (channel IN ('email', 'meeting', 'intranet', 'chat')),
  due_on        date NOT NULL,
  status        text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'approved', 'sent')),
  approved_by   uuid,
  approved_at   timestamptz,
  sent_at       timestamptz,
  created_at    timestamptz NOT NULL,
  CHECK ((status = 'draft') = (approved_by IS NULL)),
  CHECK ((status = 'sent') = (sent_at IS NOT NULL)),
  UNIQUE (initiative_id, group_name, channel, due_on)
);
CREATE INDEX cm_comm_items_initiative_idx ON cm_comm_items (initiative_id, due_on);

CREATE TABLE cm_adoption_points (
  id            uuid PRIMARY KEY,
  initiative_id uuid NOT NULL REFERENCES cm_initiatives (id),
  group_name    text NOT NULL CHECK (length(group_name) BETWEEN 1 AND 120),
  measured_on   date NOT NULL,
  adoption_pct  integer NOT NULL CHECK (adoption_pct BETWEEN 0 AND 100),
  created_at    timestamptz NOT NULL,
  UNIQUE (initiative_id, group_name, measured_on)
);

GRANT SELECT, INSERT ON cm_comm_items, cm_adoption_points TO app_rw;
GRANT UPDATE (status, approved_by, approved_at, sent_at) ON cm_comm_items TO app_rw;
