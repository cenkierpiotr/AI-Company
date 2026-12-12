-- W49 agile: retrospektywa sprintu. Jedna retro na sprint. Akcje z retro agent tylko proponuje (status 'proposed'),
-- zatwierdzenie lub odrzucenie to decyzja czlowieka (decided_by). Wpisy bez danych osobowych (tresc neutralna).

CREATE TABLE agile_retros (
  id         uuid PRIMARY KEY,
  sprint_id  uuid NOT NULL REFERENCES agile_sprints (id),
  project_id uuid NOT NULL,
  status     text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'closed')),
  closed_by  uuid,
  created_at timestamptz NOT NULL,
  CHECK ((status = 'closed') = (closed_by IS NOT NULL)),
  UNIQUE (sprint_id)
);

CREATE TABLE agile_retro_items (
  id         uuid PRIMARY KEY,
  retro_id   uuid NOT NULL REFERENCES agile_retros (id),
  kind       text NOT NULL CHECK (kind IN ('went_well', 'improve', 'action')),
  body       text NOT NULL CHECK (length(body) BETWEEN 1 AND 1000),
  status     text NOT NULL DEFAULT 'recorded' CHECK (status IN ('recorded', 'proposed', 'approved', 'rejected')),
  decided_by uuid,
  created_at timestamptz NOT NULL,
  CHECK ((kind = 'action') = (status <> 'recorded')),
  CHECK (status NOT IN ('approved', 'rejected') OR decided_by IS NOT NULL),
  UNIQUE (retro_id, kind, body)
);

GRANT SELECT, INSERT ON agile_retros, agile_retro_items TO app_rw;
GRANT UPDATE (status, closed_by) ON agile_retros TO app_rw;
GRANT UPDATE (status, decided_by) ON agile_retro_items TO app_rw;
