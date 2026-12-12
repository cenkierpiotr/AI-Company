-- M2-T09: handover, czyli przekazanie sprawy miedzy osobami i agentami.
-- Numer 0029 przydzielony zadaniu (plan: 0209). Brak PII: case_ref to techniczny identyfikator sprawy,
-- uzasadnienie wolnym tekstem lezy w pii_vault (reason_pii_ref), a pakiet kontekstu to wylacznie referencje (uuid).

-- Biezacy wlasciciel sprawy; zmienia sie wylacznie przez zaakceptowany handover.
CREATE TABLE case_owners (
  case_ref        text PRIMARY KEY CHECK (length(case_ref) BETWEEN 1 AND 128 AND case_ref !~ '[[:space:]@]'),
  owner_person_id uuid NOT NULL REFERENCES people (id),
  updated_at      timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX case_owners_owner_idx ON case_owners (owner_person_id);

CREATE TABLE handovers (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  case_ref       text NOT NULL REFERENCES case_owners (case_ref),
  from_person    uuid NOT NULL REFERENCES people (id),
  to_person      uuid NOT NULL REFERENCES people (id),
  reason_code    text NOT NULL CHECK (reason_code IN ('leave', 'reassignment', 'termination', 'escalation', 'workload', 'other')),
  reason_pii_ref uuid REFERENCES pii_vault (id),
  -- Pakiet kontekstu: {"audit_entry_ids": [uuid...], "pii_refs": [uuid...]}; taint zachowany ze zrodel koperty.
  context        jsonb NOT NULL DEFAULT '{}'::jsonb,
  taint          text NOT NULL DEFAULT 'untrusted' CHECK (taint IN ('untrusted', 'internal', 'trusted')),
  taint_sources  jsonb NOT NULL DEFAULT '[]'::jsonb,
  status         text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'accepted', 'rejected', 'cancelled')),
  requested_by   uuid NOT NULL REFERENCES people (id),
  decided_by     uuid REFERENCES people (id),
  created_at     timestamptz NOT NULL DEFAULT now(),
  decided_at     timestamptz,
  CHECK (from_person <> to_person),
  CONSTRAINT handovers_decision_complete CHECK (
    (status = 'pending' AND decided_by IS NULL AND decided_at IS NULL)
    OR (status <> 'pending' AND decided_by IS NOT NULL AND decided_at IS NOT NULL)
  )
);

-- Co najwyzej jeden oczekujacy handover na sprawe.
CREATE UNIQUE INDEX handovers_one_pending_idx ON handovers (case_ref) WHERE status = 'pending';
CREATE INDEX handovers_to_person_idx ON handovers (to_person, status);
CREATE INDEX handovers_case_idx ON handovers (case_ref, created_at);

GRANT SELECT, INSERT, UPDATE ON case_owners TO app_rw;
GRANT SELECT, INSERT, UPDATE ON handovers TO app_rw;
