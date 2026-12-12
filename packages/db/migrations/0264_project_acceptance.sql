-- W49 Task 7: odbior (protokol z podpisem czlowieka) i szkice faktur z odbioru. Podpis = signed_by + skrot protokolu;
-- agent nie podpisuje (serwis; CHECK: podpisany wymaga signed_by). Faktura tylko jako szkic (draft_ref z portu).

CREATE TABLE project_acceptances (
  id               uuid PRIMARY KEY,
  project_id       uuid NOT NULL REFERENCES projects (id),
  milestone_id     uuid NOT NULL REFERENCES project_milestones (id),
  status           text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'pending_signature', 'signed', 'rejected')),
  protocol_sha256  text NOT NULL CHECK (protocol_sha256 ~ '^[0-9a-f]{64}$'),
  prepared_by      uuid NOT NULL,
  signed_by        uuid,
  signed_at        timestamptz,
  rejected_by      uuid,
  rejection_reason text CHECK (rejection_reason IN ('scope_incomplete', 'quality', 'documents_missing', 'other')),
  created_at       timestamptz NOT NULL,
  CHECK ((status = 'signed') = (signed_by IS NOT NULL)),
  CHECK ((signed_by IS NULL) = (signed_at IS NULL)),
  CHECK ((status = 'rejected') = (rejected_by IS NOT NULL AND rejection_reason IS NOT NULL))
);
-- Jeden aktywny (nieodrzucony) odbior na kamien milowy.
CREATE UNIQUE INDEX project_acceptances_milestone_uq ON project_acceptances (milestone_id) WHERE status <> 'rejected';

CREATE TABLE project_invoice_drafts (
  id            uuid PRIMARY KEY,
  acceptance_id uuid NOT NULL UNIQUE REFERENCES project_acceptances (id),
  project_id    uuid NOT NULL REFERENCES projects (id),
  draft_ref     text NOT NULL CHECK (length(draft_ref) BETWEEN 1 AND 120),
  amount_minor  bigint NOT NULL CHECK (amount_minor > 0),
  created_at    timestamptz NOT NULL
);

GRANT SELECT, INSERT ON project_acceptances, project_invoice_drafts TO app_rw;
GRANT UPDATE (status, protocol_sha256, signed_by, signed_at, rejected_by, rejection_reason) ON project_acceptances TO app_rw;
