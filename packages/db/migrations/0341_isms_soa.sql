-- W51 Task 3: deklaracja stosowania (SoA, ISO 27001). Wersjonowana; zaakceptowana wersja jest niezmienna,
-- a akceptacja (accepted_by) wymaga czlowieka. Naraz tylko jedna wersja robocza lub zaproponowana.

CREATE TABLE isms_soa_declarations (
  id          uuid PRIMARY KEY,
  version     integer NOT NULL CHECK (version >= 1),
  status      text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'proposed', 'accepted')),
  accepted_by uuid,
  accepted_at timestamptz,
  created_at  timestamptz NOT NULL,
  CHECK ((status = 'accepted') = (accepted_by IS NOT NULL)),
  CHECK ((accepted_by IS NULL) = (accepted_at IS NULL)),
  UNIQUE (version)
);
CREATE UNIQUE INDEX isms_soa_open_uq ON isms_soa_declarations ((1)) WHERE status <> 'accepted';

CREATE TABLE isms_soa_entries (
  id               uuid PRIMARY KEY,
  declaration_id   uuid NOT NULL REFERENCES isms_soa_declarations (id),
  control_ref      text NOT NULL CHECK (control_ref ~ '^A\.[5-8]\.[0-9]{1,2}$'),
  applicable       boolean NOT NULL,
  implementation   text CHECK (implementation IN ('implemented', 'planned')),
  exclusion_reason text CHECK (exclusion_reason IN ('not_in_scope', 'risk_accepted', 'legal_exclusion')),
  created_at       timestamptz NOT NULL,
  CHECK ((applicable AND implementation IS NOT NULL AND exclusion_reason IS NULL) OR (NOT applicable AND implementation IS NULL AND exclusion_reason IS NOT NULL)),
  UNIQUE (declaration_id, control_ref)
);

GRANT SELECT, INSERT ON isms_soa_declarations, isms_soa_entries TO app_rw;
GRANT UPDATE (status, accepted_by, accepted_at) ON isms_soa_declarations TO app_rw;
GRANT UPDATE (applicable, implementation, exclusion_reason) ON isms_soa_entries TO app_rw;
