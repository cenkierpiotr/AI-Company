-- W50 Task 5: zarzad (czlonkowie, uchwaly, posiedzenia, protokoly). Czlonek to uuid (bez nazwisk w tej tabeli).
-- Podpis uchwaly i protokolu oraz glos: tylko czlowiek (logika serwisu); podpisany dokument jest niezmienny.

CREATE TABLE board_members (
  member_ref uuid PRIMARY KEY,
  active     boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL
);

CREATE TABLE board_resolutions (
  id         uuid PRIMARY KEY,
  number     text NOT NULL UNIQUE CHECK (number ~ '^\d{4}/\d{3}$'),
  title      text NOT NULL CHECK (length(title) BETWEEN 1 AND 200),
  body       text NOT NULL CHECK (length(body) BETWEEN 1 AND 8000),
  status     text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'voting', 'adopted', 'rejected', 'signed')),
  signed_by  uuid,
  signed_at  timestamptz,
  created_at timestamptz NOT NULL,
  CHECK ((status = 'signed') = (signed_by IS NOT NULL AND signed_at IS NOT NULL))
);

CREATE TABLE board_votes (
  resolution_id uuid NOT NULL REFERENCES board_resolutions (id),
  member_ref    uuid NOT NULL REFERENCES board_members (member_ref),
  choice        text NOT NULL CHECK (choice IN ('for', 'against', 'abstain')),
  cast_at       timestamptz NOT NULL,
  PRIMARY KEY (resolution_id, member_ref)
);

GRANT SELECT, INSERT ON board_members, board_resolutions, board_votes TO app_rw;
GRANT UPDATE (active) ON board_members TO app_rw;
GRANT UPDATE (status, signed_by, signed_at) ON board_resolutions TO app_rw;
