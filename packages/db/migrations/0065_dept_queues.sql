-- OIC-T06: kolejki zadan dzialowych z SLA i przydzialem. Bez danych osobowych: osoba tylko jako id z people,
-- etykiety to kody techniczne. mailbox_id bez FK: tabela skrzynek (OIC-T05, 0064) powstaje w osobnej galezi;
-- referencja logiczna, FK dodaje migracja po scaleniu T05. task_id opcjonalnie wiaze pozycje z tasks (0001).

CREATE TABLE dept_queues (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name        text NOT NULL,
  mailbox_id  uuid NOT NULL,
  archived_at timestamptz,
  created_at  timestamptz NOT NULL DEFAULT now()
);
-- Jedna aktywna kolejka na skrzynke.
CREATE UNIQUE INDEX dept_queues_mailbox_uq ON dept_queues (mailbox_id) WHERE archived_at IS NULL;

CREATE TABLE dept_queue_sla (
  queue_id    uuid NOT NULL REFERENCES dept_queues (id),
  priority    text NOT NULL CHECK (priority IN ('low', 'normal', 'high', 'urgent')),
  sla_minutes integer NOT NULL CHECK (sla_minutes > 0 AND sla_minutes <= 525600),
  PRIMARY KEY (queue_id, priority)
);

CREATE TABLE dept_queue_items (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  queue_id           uuid NOT NULL REFERENCES dept_queues (id),
  task_id            uuid REFERENCES tasks (id),
  kind               text NOT NULL,
  priority           text NOT NULL DEFAULT 'normal' CHECK (priority IN ('low', 'normal', 'high', 'urgent')),
  state              text NOT NULL DEFAULT 'open' CHECK (state IN ('open', 'done', 'cancelled')),
  assignee_person_id uuid REFERENCES people (id),
  created_at         timestamptz NOT NULL DEFAULT now(),
  due_at             timestamptz NOT NULL,
  sla_breached_at    timestamptz,
  closed_at          timestamptz
);
CREATE INDEX dept_queue_items_queue_idx ON dept_queue_items (queue_id, state);
CREATE INDEX dept_queue_items_due_idx ON dept_queue_items (due_at) WHERE state = 'open' AND sla_breached_at IS NULL;
CREATE INDEX dept_queue_items_assignee_idx ON dept_queue_items (assignee_person_id) WHERE assignee_person_id IS NOT NULL;

-- Historia przydzialu (append-only): kto, komu, kiedy.
CREATE TABLE dept_queue_assignments (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  item_id     uuid NOT NULL REFERENCES dept_queue_items (id),
  from_person uuid REFERENCES people (id),
  to_person   uuid REFERENCES people (id),
  changed_by  uuid NOT NULL,
  changed_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX dept_queue_assignments_item_idx ON dept_queue_assignments (item_id, changed_at);

GRANT SELECT, INSERT, UPDATE ON dept_queues, dept_queue_sla, dept_queue_items TO app_rw;
GRANT SELECT, INSERT ON dept_queue_assignments TO app_rw;
