-- W53 Task 7: rozliczenia wewnatrzgrupowe jako SZKICE do decyzji czlowieka (autor nie decyduje). Bez kwot w modelu: dokument rozliczenia wskazuje doc_ref.

CREATE TABLE group_settlements (
  id          uuid PRIMARY KEY,
  from_code   text NOT NULL REFERENCES group_entities (code),
  to_code     text NOT NULL REFERENCES group_entities (code),
  doc_ref     text NOT NULL CHECK (length(doc_ref) BETWEEN 1 AND 100),
  description text NOT NULL CHECK (length(description) BETWEEN 1 AND 1000),
  status     text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'pending_approval', 'approved', 'rejected', 'done')),
  drafted_by uuid NOT NULL,
  decided_by uuid,
  created_at timestamptz NOT NULL,
  decided_at timestamptz,
  done_at    timestamptz,
  CHECK (decided_by IS NULL OR decided_by <> drafted_by),
  CHECK ((decided_by IS NULL) = (decided_at IS NULL)),
  CHECK (status <> 'done' OR done_at IS NOT NULL),
  CHECK (from_code <> to_code)
);
CREATE UNIQUE INDEX group_settlements_key_uq ON group_settlements (from_code, to_code, doc_ref) WHERE status <> 'rejected';

GRANT SELECT, INSERT ON group_settlements TO app_rw;
GRANT UPDATE (status, decided_by, decided_at, done_at) ON group_settlements TO app_rw;
