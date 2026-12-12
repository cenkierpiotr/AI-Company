-- W51 Task 8: polisy ubezpieczeniowe. Bez kwot i skladek. Numer polisy jednoznaczny; wlasciciel to odnosnik uuid.
-- Wygasniecie wynika z daty konca; anulowanie (cancelled_by) tylko czlowiek. Brak DELETE.

CREATE TABLE ins_policies (
  id           uuid PRIMARY KEY,
  number       text NOT NULL CHECK (number ~ '^[A-Z0-9][A-Z0-9/-]{2,39}$'),
  kind         text NOT NULL CHECK (kind IN ('property', 'liability', 'fleet', 'cyber', 'health')),
  insurer      text NOT NULL CHECK (length(insurer) BETWEEN 1 AND 200),
  start_on     date NOT NULL,
  end_on       date NOT NULL,
  owner_ref    uuid NOT NULL,
  status       text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'cancelled')),
  cancelled_by uuid,
  cancelled_at timestamptz,
  created_at   timestamptz NOT NULL,
  CHECK (end_on > start_on),
  CHECK ((status = 'cancelled') = (cancelled_by IS NOT NULL)),
  CHECK ((cancelled_by IS NULL) = (cancelled_at IS NULL)),
  UNIQUE (number)
);

GRANT SELECT, INSERT ON ins_policies TO app_rw;
GRANT UPDATE (status, cancelled_by, cancelled_at) ON ins_policies TO app_rw;
