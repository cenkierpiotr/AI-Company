-- M2-T06: zespoly projektowe (ludzie i agenci). Numer 0026 przydzielony zadaniu (plan: 0206).
-- Tabela tasks istnieje z 0001_core: tu tylko dodajemy kolumny i indeks. Bez danych osobowych:
-- osoba to wylacznie id z people, name/project_ref to techniczne etykiety zespolu.

CREATE TABLE teams (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name        text NOT NULL,
  project_ref text,
  created_at  timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE team_members (
  team_id   uuid NOT NULL REFERENCES teams (id),
  person_id uuid NOT NULL REFERENCES people (id),
  role      text NOT NULL DEFAULT 'member' CHECK (role IN ('lead', 'member')),
  added_at  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (team_id, person_id)
);
CREATE INDEX team_members_person_idx ON team_members (person_id);

ALTER TABLE tasks ADD COLUMN team_id uuid REFERENCES teams (id);
ALTER TABLE tasks ADD COLUMN assignee_person_id uuid REFERENCES people (id);
CREATE INDEX tasks_team_idx ON tasks (team_id) WHERE team_id IS NOT NULL;
CREATE INDEX tasks_assignee_idx ON tasks (assignee_person_id) WHERE assignee_person_id IS NOT NULL;

GRANT SELECT, INSERT, UPDATE ON teams, team_members TO app_rw;
