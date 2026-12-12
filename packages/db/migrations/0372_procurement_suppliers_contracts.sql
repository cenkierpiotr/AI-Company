-- W52 Task 2: ocena dostawcow (okresowa, jedna na dostawce i miesiac) i umowy zakupowe.
-- Podpis umowy (signed_by) tylko po propozycji podpisu; to czlowiek. Daty waznosci: valid_to >= valid_from.

CREATE TABLE proc_supplier_scores (
  supplier_ref text NOT NULL CHECK (supplier_ref ~ '^[A-Za-z0-9:_./-]{1,100}$'),
  period       text NOT NULL CHECK (period ~ '^\d{4}-(0[1-9]|1[0-2])$'),
  on_time_pct  integer NOT NULL CHECK (on_time_pct BETWEEN 0 AND 100),
  quality_pct  integer NOT NULL CHECK (quality_pct BETWEEN 0 AND 100),
  score        integer NOT NULL CHECK (score BETWEEN 0 AND 100),
  created_at   timestamptz NOT NULL,
  PRIMARY KEY (supplier_ref, period)
);

CREATE TABLE proc_purchase_contracts (
  id           uuid PRIMARY KEY,
  ref          text NOT NULL UNIQUE CHECK (ref ~ '^[A-Za-z0-9:_./-]{1,100}$'),
  supplier_ref text NOT NULL CHECK (supplier_ref ~ '^[A-Za-z0-9:_./-]{1,100}$'),
  valid_from   date NOT NULL,
  valid_to     date NOT NULL,
  status       text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'signature_proposed', 'signed', 'terminated')),
  signed_by    uuid,
  created_at   timestamptz NOT NULL,
  CHECK (valid_to >= valid_from),
  CHECK ((status IN ('signed', 'terminated')) = (signed_by IS NOT NULL))
);

GRANT SELECT, INSERT ON proc_supplier_scores, proc_purchase_contracts TO app_rw;
GRANT UPDATE (status, signed_by) ON proc_purchase_contracts TO app_rw;
