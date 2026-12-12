-- W53 Task 4: umowy najmu (wynajem i dzierzawa) jako SZKICE; podpisanie odnotowuje czlowiek inny niz autor. Bez kwot w modelu (dokument wskazuje doc_ref).

CREATE TABLE facility_leases (
  id           uuid PRIMARY KEY,
  property     text NOT NULL CHECK (length(property) BETWEEN 1 AND 200),
  counterparty text NOT NULL CHECK (length(counterparty) BETWEEN 1 AND 200),
  direction    text NOT NULL CHECK (direction IN ('lease_in', 'lease_out')),
  start_date   text NOT NULL CHECK (start_date ~ '^\d{4}-\d{2}-\d{2}$'),
  end_date     text NOT NULL CHECK (end_date ~ '^\d{4}-\d{2}-\d{2}$'),
  doc_ref      text NOT NULL CHECK (length(doc_ref) BETWEEN 1 AND 100),
  status     text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'pending_approval', 'approved', 'rejected', 'done')),
  drafted_by uuid NOT NULL,
  decided_by uuid,
  created_at timestamptz NOT NULL,
  decided_at timestamptz,
  done_at    timestamptz,
  CHECK (decided_by IS NULL OR decided_by <> drafted_by),
  CHECK ((decided_by IS NULL) = (decided_at IS NULL)),
  CHECK (status <> 'done' OR done_at IS NOT NULL),
  CHECK (end_date > start_date)
);
CREATE UNIQUE INDEX facility_leases_key_uq ON facility_leases (property, counterparty, start_date) WHERE status <> 'rejected';

GRANT SELECT, INSERT ON facility_leases TO app_rw;
GRANT UPDATE (status, decided_by, decided_at, done_at) ON facility_leases TO app_rw;
