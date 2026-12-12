-- W49 change-mgmt: inicjatywy zmiany organizacyjnej i ocena wplywu na grupy (dzialy/role).
-- To nie jest pmo_change_requests (zmiana w projekcie). Sponsor to tylko odnosnik (sponsor_ref, uuid); dane osobowe w pii_vault.
-- Ocene przygotowuje agent (status assessed); zatwierdzenie to decyzja czlowieka (approved_by).

CREATE TABLE cm_initiatives (
  id          uuid PRIMARY KEY,
  title       text NOT NULL CHECK (length(title) BETWEEN 1 AND 200),
  description text NOT NULL CHECK (length(description) BETWEEN 1 AND 2000),
  sponsor_ref uuid NOT NULL,
  go_live_on  date NOT NULL,
  status      text NOT NULL DEFAULT 'proposed' CHECK (status IN ('proposed', 'assessed', 'approved', 'rolled_out', 'closed')),
  assessed_by uuid,
  approved_by uuid,
  created_at  timestamptz NOT NULL,
  updated_at  timestamptz NOT NULL,
  approved_at timestamptz,
  CHECK (status = 'proposed' OR assessed_by IS NOT NULL),
  CHECK (status NOT IN ('approved', 'rolled_out', 'closed') OR approved_by IS NOT NULL),
  UNIQUE (title)
);
CREATE INDEX cm_initiatives_status_idx ON cm_initiatives (status, go_live_on);

CREATE TABLE cm_group_impacts (
  id            uuid PRIMARY KEY,
  initiative_id uuid NOT NULL REFERENCES cm_initiatives (id),
  group_name    text NOT NULL CHECK (length(group_name) BETWEEN 1 AND 120),
  headcount     integer NOT NULL CHECK (headcount BETWEEN 0 AND 1000000),
  impact_level  text NOT NULL CHECK (impact_level IN ('none', 'low', 'medium', 'high')),
  readiness     integer NOT NULL CHECK (readiness BETWEEN 1 AND 5),
  created_at    timestamptz NOT NULL,
  UNIQUE (initiative_id, group_name)
);

GRANT SELECT, INSERT ON cm_initiatives, cm_group_impacts TO app_rw;
GRANT UPDATE (status, assessed_by, approved_by, approved_at, updated_at) ON cm_initiatives TO app_rw;
