-- W49 lean-sixsigma: bramki DMAIC (decyzja czlowieka) i korzysci. Kwoty w groszach (bigint, bez floatow).
-- Zatwierdzona/odrzucona bramka i potwierdzona korzysc wymagaja decydenta (decided_by / confirmed_by).

CREATE TABLE ls_gates (
  id          uuid PRIMARY KEY,
  project_id  uuid NOT NULL REFERENCES ls_projects (id),
  from_phase  text NOT NULL CHECK (from_phase IN ('define', 'measure', 'analyze', 'improve', 'control')),
  to_phase    text NOT NULL CHECK (to_phase IN ('measure', 'analyze', 'improve', 'control', 'closed')),
  status      text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected')),
  proposed_by uuid NOT NULL,
  decided_by  uuid,
  created_at  timestamptz NOT NULL,
  decided_at  timestamptz,
  CHECK ((status = 'pending') = (decided_by IS NULL)),
  CHECK (
    (from_phase = 'define' AND to_phase = 'measure') OR (from_phase = 'measure' AND to_phase = 'analyze') OR
    (from_phase = 'analyze' AND to_phase = 'improve') OR (from_phase = 'improve' AND to_phase = 'control') OR
    (from_phase = 'control' AND to_phase = 'closed')
  ),
  UNIQUE (project_id, from_phase)
);

CREATE TABLE ls_benefits (
  id           uuid PRIMARY KEY,
  project_id   uuid NOT NULL REFERENCES ls_projects (id),
  description  text NOT NULL CHECK (length(description) BETWEEN 1 AND 1000),
  amount_minor bigint NOT NULL CHECK (amount_minor >= 0),
  status       text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'confirmed')),
  confirmed_by uuid,
  created_at   timestamptz NOT NULL,
  CHECK ((status = 'confirmed') = (confirmed_by IS NOT NULL)),
  UNIQUE (project_id, description)
);

GRANT SELECT, INSERT ON ls_gates, ls_benefits TO app_rw;
GRANT UPDATE (status, proposed_by, decided_by, decided_at) ON ls_gates TO app_rw;
GRANT UPDATE (status, confirmed_by) ON ls_benefits TO app_rw;
