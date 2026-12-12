-- W51 Task 8: szkody. Zgloszenie do ubezpieczyciela (submitted_by) to dzialanie wychodzace: tylko czlowiek po zatwierdzeniu.
-- Rozstrzygniecie (resolved_by) rowniez tylko czlowiek. Bez opisu szkody i kwot. Jedna szkoda na (polisa, dzien, kategoria).

CREATE TABLE ins_claims (
  id           uuid PRIMARY KEY,
  policy_id    uuid NOT NULL REFERENCES ins_policies (id),
  occurred_on  date NOT NULL,
  category     text NOT NULL CHECK (category IN ('damage', 'theft', 'liability', 'other')),
  status       text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'proposed', 'submitted', 'settled', 'rejected')),
  submitted_by uuid,
  submitted_at timestamptz,
  resolved_by  uuid,
  resolved_on  date,
  created_at   timestamptz NOT NULL,
  CHECK ((status IN ('submitted', 'settled', 'rejected')) = (submitted_by IS NOT NULL)),
  CHECK ((submitted_by IS NULL) = (submitted_at IS NULL)),
  CHECK ((status IN ('settled', 'rejected')) = (resolved_by IS NOT NULL)),
  CHECK ((resolved_by IS NULL) = (resolved_on IS NULL)),
  UNIQUE (policy_id, occurred_on, category)
);

GRANT SELECT, INSERT ON ins_claims TO app_rw;
GRANT UPDATE (status, submitted_by, submitted_at, resolved_by, resolved_on) ON ins_claims TO app_rw;
