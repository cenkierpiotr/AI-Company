-- W50 Task 5: posiedzenia i protokoly (szkic przez agenta, podpis tylko czlowiek) oraz prosby o podpis (idempotentne po obiekcie).

CREATE TABLE board_meetings (
  id           uuid PRIMARY KEY,
  scheduled_at timestamptz NOT NULL,
  agenda       text NOT NULL CHECK (length(agenda) BETWEEN 1 AND 4000),
  status       text NOT NULL DEFAULT 'planned' CHECK (status IN ('planned', 'held')),
  created_at   timestamptz NOT NULL,
  UNIQUE (scheduled_at)
);

CREATE TABLE board_minutes (
  id         uuid PRIMARY KEY,
  meeting_id uuid NOT NULL UNIQUE REFERENCES board_meetings (id),
  body       text NOT NULL CHECK (length(body) BETWEEN 1 AND 20000),
  status     text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'signed')),
  signed_by  uuid,
  signed_at  timestamptz,
  created_at timestamptz NOT NULL,
  CHECK ((status = 'signed') = (signed_by IS NOT NULL AND signed_at IS NOT NULL))
);

CREATE TABLE board_signature_requests (
  subject_id uuid NOT NULL,
  kind       text NOT NULL CHECK (kind IN ('resolution', 'minutes')),
  created_at timestamptz NOT NULL,
  PRIMARY KEY (subject_id, kind)
);

GRANT SELECT, INSERT ON board_meetings, board_minutes, board_signature_requests TO app_rw;
GRANT UPDATE (status) ON board_meetings TO app_rw;
GRANT UPDATE (body, status, signed_by, signed_at) ON board_minutes TO app_rw;
