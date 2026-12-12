-- W51 Task 8: odnowienia polis. Agent planuje i proponuje; decyzje (odnowic albo nie) zapisuje czlowiek (decided_by).
-- Jedno odnowienie na (polisa, termin). Brak DELETE.

CREATE TABLE ins_renewals (
  id         uuid PRIMARY KEY,
  policy_id  uuid NOT NULL REFERENCES ins_policies (id),
  renewal_on date NOT NULL,
  status     text NOT NULL DEFAULT 'planned' CHECK (status IN ('planned', 'proposed', 'decided')),
  decision   text CHECK (decision IN ('renew', 'not_renew')),
  decided_by uuid,
  decided_at timestamptz,
  created_at timestamptz NOT NULL,
  CHECK ((status = 'decided') = (decision IS NOT NULL)),
  CHECK ((decision IS NULL) = (decided_by IS NULL)),
  CHECK ((decided_by IS NULL) = (decided_at IS NULL)),
  UNIQUE (policy_id, renewal_on)
);

GRANT SELECT, INSERT ON ins_renewals TO app_rw;
GRANT UPDATE (status, decision, decided_by, decided_at) ON ins_renewals TO app_rw;
