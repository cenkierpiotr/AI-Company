-- W49 Task 5: rejestr ryzyk projektu, interesariusze i plan komunikacji. Projekt to tylko odnosnik (project_id + tytul),
-- bo modul projects jest osobny. Dane osobowe interesariuszy leza w pii_vault; tu wylacznie `person_ref` (uuid).
-- Zaakceptowanie i zamkniecie ryzyka oraz zatwierdzenie planu komunikacji to decyzje czlowieka (decided_by / approved_by).
-- Konwencja repo: bez RLS (uprawnienia kolumnowe dla app_rw).

CREATE TABLE pmo_risks (
  id            uuid PRIMARY KEY,
  project_id    uuid NOT NULL,
  project_title text NOT NULL CHECK (length(project_title) BETWEEN 1 AND 200),
  title         text NOT NULL CHECK (length(title) BETWEEN 1 AND 200),
  category      text NOT NULL CHECK (category IN ('schedule', 'scope', 'budget', 'quality', 'resource', 'external')),
  probability   integer NOT NULL CHECK (probability BETWEEN 1 AND 5),
  impact        integer NOT NULL CHECK (impact BETWEEN 1 AND 5),
  score         integer NOT NULL,
  status        text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'mitigating', 'accepted', 'closed')),
  mitigation    text CHECK (mitigation IS NULL OR length(mitigation) BETWEEN 1 AND 1000),
  owner_ref     uuid,
  decided_by    uuid,
  created_at    timestamptz NOT NULL,
  updated_at    timestamptz NOT NULL,
  CHECK (score = probability * impact),
  CHECK (status NOT IN ('accepted', 'closed') OR decided_by IS NOT NULL),
  UNIQUE (project_id, title)
);
CREATE INDEX pmo_risks_project_idx ON pmo_risks (project_id, score DESC);

CREATE TABLE pmo_stakeholders (
  id          uuid PRIMARY KEY,
  project_id  uuid NOT NULL,
  person_ref  uuid NOT NULL,
  role        text NOT NULL CHECK (role IN ('sponsor', 'owner', 'team', 'customer', 'supplier', 'regulator')),
  influence   integer NOT NULL CHECK (influence BETWEEN 1 AND 5),
  interest    integer NOT NULL CHECK (interest BETWEEN 1 AND 5),
  created_at  timestamptz NOT NULL,
  UNIQUE (project_id, person_ref)
);

CREATE TABLE pmo_comm_items (
  id             uuid PRIMARY KEY,
  project_id     uuid NOT NULL,
  stakeholder_id uuid NOT NULL REFERENCES pmo_stakeholders (id),
  topic          text NOT NULL CHECK (length(topic) BETWEEN 1 AND 200),
  channel        text NOT NULL CHECK (channel IN ('email', 'meeting', 'report', 'chat')),
  cadence        text NOT NULL CHECK (cadence IN ('weekly', 'biweekly', 'monthly', 'milestone')),
  status         text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'approved')),
  approved_by    uuid,
  created_at     timestamptz NOT NULL,
  approved_at    timestamptz,
  CHECK ((status = 'approved') = (approved_by IS NOT NULL)),
  UNIQUE (stakeholder_id, topic)
);

GRANT SELECT, INSERT ON pmo_risks, pmo_stakeholders, pmo_comm_items TO app_rw;
GRANT UPDATE (probability, impact, score, status, mitigation, owner_ref, decided_by, updated_at) ON pmo_risks TO app_rw;
-- RODO: interesariusza i jego pozycje planu mozna usunac na wniosek.
GRANT DELETE ON pmo_stakeholders, pmo_comm_items TO app_rw;
GRANT UPDATE (status, approved_by, approved_at) ON pmo_comm_items TO app_rw;
