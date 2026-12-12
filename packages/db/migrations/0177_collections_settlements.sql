-- W47 Task 4: ugody ratalne. Saldo nalezosci zmienia dopiero wplata; sama ugoda wymaga zatwierdzenia czlowieka (intent.settlement.approve).
CREATE TABLE settlements (
  id             uuid PRIMARY KEY,
  receivable_id  uuid NOT NULL REFERENCES receivables (id),
  status         text NOT NULL DEFAULT 'proposed' CHECK (status IN ('proposed', 'approved', 'rejected')),
  installments   jsonb NOT NULL,
  proposed_by    text NOT NULL CHECK (proposed_by ~ '^[A-Za-z0-9_:-]{1,64}$'),
  decided_by     text CHECK (decided_by ~ '^[A-Za-z0-9_:-]{1,64}$'),
  created_at     timestamptz NOT NULL,
  decided_at     timestamptz,
  CHECK ((decided_by IS NULL) = (decided_at IS NULL))
);
CREATE UNIQUE INDEX settlements_one_active_idx ON settlements (receivable_id) WHERE status IN ('proposed', 'approved');

GRANT SELECT, INSERT ON settlements TO app_rw;
GRANT UPDATE (status, decided_by, decided_at) ON settlements TO app_rw;
