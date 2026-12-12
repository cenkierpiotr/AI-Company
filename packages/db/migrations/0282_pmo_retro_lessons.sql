-- W49 Task 8: retrospektywa i lekcje. Lekcja trafia do kb dopiero po zatwierdzeniu przez czlowieka (decided_by),
-- a publikacja jest idempotentna (kb_ref zapisany raz). Wpisy retrospektywy bez danych osobowych (tresc neutralna).

CREATE TABLE pmo_retros (
  id            uuid PRIMARY KEY,
  project_id    uuid NOT NULL,
  project_title text NOT NULL CHECK (length(project_title) BETWEEN 1 AND 200),
  held_on       date NOT NULL,
  status        text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'closed')),
  closed_by     uuid,
  created_at    timestamptz NOT NULL,
  CHECK ((status = 'closed') = (closed_by IS NOT NULL)),
  UNIQUE (project_id, held_on)
);

CREATE TABLE pmo_retro_items (
  id         uuid PRIMARY KEY,
  retro_id   uuid NOT NULL REFERENCES pmo_retros (id),
  kind       text NOT NULL CHECK (kind IN ('went_well', 'improve', 'action')),
  body       text NOT NULL CHECK (length(body) BETWEEN 1 AND 1000),
  created_at timestamptz NOT NULL,
  UNIQUE (retro_id, kind, body)
);

CREATE TABLE pmo_lessons (
  id          uuid PRIMARY KEY,
  project_id  uuid NOT NULL,
  retro_id    uuid NOT NULL REFERENCES pmo_retros (id),
  title       text NOT NULL CHECK (length(title) BETWEEN 1 AND 200),
  body        text NOT NULL CHECK (length(body) BETWEEN 1 AND 4000),
  status      text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'approved', 'rejected', 'published')),
  decided_by  uuid,
  kb_ref      uuid,
  created_at  timestamptz NOT NULL,
  CHECK (status = 'draft' OR decided_by IS NOT NULL),
  CHECK ((status = 'published') = (kb_ref IS NOT NULL)),
  UNIQUE (retro_id, title)
);

GRANT SELECT, INSERT ON pmo_retros, pmo_retro_items, pmo_lessons TO app_rw;
GRANT UPDATE (status, closed_by) ON pmo_retros TO app_rw;
GRANT UPDATE (status, decided_by, kb_ref) ON pmo_lessons TO app_rw;
