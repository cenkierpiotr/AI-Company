-- W47 Task 6: onboarding (checklista) i urlopy. `person_id` to identyfikator osoby (uuid), bez danych osobowych w tekscie.
-- DELETE dla app_rw: wniosek RODO o usuniecie osoby czysci checkliste i urlopy.
-- Jedna checklista na osobe i jeden wniosek urlopowy na (osoba, od, do): idempotencja zdarzen.

CREATE TABLE hr_onboarding_items (
  person_id    uuid NOT NULL,
  item         text NOT NULL CHECK (item IN ('accounts', 'equipment_sale', 'trainings')),
  status       text NOT NULL DEFAULT 'todo' CHECK (status IN ('todo', 'done')),
  created_at   timestamptz NOT NULL,
  completed_at timestamptz,
  PRIMARY KEY (person_id, item)
);

CREATE TABLE hr_leave_requests (
  id          uuid PRIMARY KEY,
  person_id   uuid NOT NULL,
  from_date   date NOT NULL,
  to_date     date NOT NULL,
  status      text NOT NULL DEFAULT 'requested' CHECK (status IN ('requested', 'approved', 'rejected')),
  decided_by  uuid,
  created_at  timestamptz NOT NULL,
  decided_at  timestamptz,
  CHECK (to_date >= from_date),
  CHECK ((decided_by IS NULL) = (decided_at IS NULL)),
  CHECK (decided_by IS NULL OR decided_by <> person_id),
  UNIQUE (person_id, from_date, to_date)
);

GRANT SELECT, INSERT, DELETE ON hr_onboarding_items, hr_leave_requests TO app_rw;
GRANT UPDATE (status, completed_at) ON hr_onboarding_items TO app_rw;
GRANT UPDATE (status, decided_by, decided_at) ON hr_leave_requests TO app_rw;
