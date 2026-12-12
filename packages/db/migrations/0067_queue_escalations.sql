-- OIC-T07: eskalacje SLA po lancuchu RACI. Bez danych osobowych: osoby tylko jako id z people, kody techniczne.
-- Lancuch eskalacji per kolejka (kolejnosc = level), eskalacje append-only z kluczem (item_id, level) = idempotencja.

CREATE TABLE queue_escalation_chain (
  queue_id     uuid NOT NULL REFERENCES dept_queues (id),
  level        integer NOT NULL CHECK (level >= 1 AND level <= 10),
  person_id    uuid NOT NULL REFERENCES people (id),
  raci_role    text NOT NULL CHECK (raci_role IN ('R', 'A', 'C', 'I')),
  after_minutes integer NOT NULL CHECK (after_minutes >= 0 AND after_minutes <= 525600),
  PRIMARY KEY (queue_id, level)
);

CREATE TABLE queue_escalations (
  item_id       uuid NOT NULL REFERENCES dept_queue_items (id),
  level         integer NOT NULL CHECK (level >= 1 AND level <= 10),
  person_id     uuid NOT NULL REFERENCES people (id),
  raci_role     text NOT NULL CHECK (raci_role IN ('R', 'A', 'C', 'I')),
  -- Gdy powiadomiono zastepce: id delegacji (podstawa) i autor delegacji; osoba z lancucha w from_person_id.
  delegation_id uuid REFERENCES delegations (id),
  from_person_id uuid REFERENCES people (id),
  delegated_by  uuid,
  escalated_at  timestamptz NOT NULL DEFAULT now(),
  notified_at   timestamptz,
  PRIMARY KEY (item_id, level)
);
CREATE INDEX queue_escalations_pending_idx ON queue_escalations (escalated_at) WHERE notified_at IS NULL;

GRANT SELECT, INSERT, UPDATE ON queue_escalation_chain TO app_rw;
GRANT SELECT, INSERT, UPDATE ON queue_escalations TO app_rw;
GRANT DELETE ON queue_escalation_chain TO app_rw;
