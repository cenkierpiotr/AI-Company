-- W51 Task 5: zmiany IT. Zatwierdzenie, odrzucenie i wdrozenie (decided_by) zapisuje wylacznie czlowiek.
-- Jedna zmiana na zgloszenie; brak DELETE.

CREATE TABLE itsm_changes (
  id         uuid PRIMARY KEY,
  ticket_id  uuid NOT NULL REFERENCES itsm_tickets (id),
  risk       text NOT NULL CHECK (risk IN ('low', 'medium', 'high')),
  status     text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'proposed', 'approved', 'rejected', 'implemented')),
  decided_by uuid,
  decided_at timestamptz,
  created_at timestamptz NOT NULL,
  CHECK ((status IN ('approved', 'rejected', 'implemented')) = (decided_by IS NOT NULL)),
  CHECK ((decided_by IS NULL) = (decided_at IS NULL)),
  UNIQUE (ticket_id)
);

GRANT SELECT, INSERT ON itsm_changes TO app_rw;
GRANT UPDATE (risk, status, decided_by, decided_at) ON itsm_changes TO app_rw;
