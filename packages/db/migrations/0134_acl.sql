-- M5-T07: ACL dokumentow i wiedzy. Deny by default: brak wiersza = brak dostepu (poza wlascicielem dokumentu).
-- subject_id wskazuje osobe/zespol/jednostke/agenta po uuid; bez FK, bo zalezy od subject_type.

CREATE TABLE document_acl (
  document_id  uuid NOT NULL REFERENCES documents (id) ON DELETE CASCADE,
  subject_type text NOT NULL CHECK (subject_type IN ('person', 'team', 'org_unit', 'agent')),
  subject_id   uuid NOT NULL,
  permission   text NOT NULL CHECK (permission IN ('read', 'write')),
  granted_by   uuid REFERENCES people (id),
  created_at   timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (document_id, subject_type, subject_id, permission)
);
CREATE INDEX document_acl_subject_idx ON document_acl (subject_type, subject_id);

CREATE TABLE kb_acl (
  article_id   uuid NOT NULL REFERENCES kb_articles (id) ON DELETE CASCADE,
  subject_type text NOT NULL CHECK (subject_type IN ('person', 'team', 'org_unit', 'agent')),
  subject_id   uuid NOT NULL,
  permission   text NOT NULL CHECK (permission IN ('read', 'write')),
  granted_by   uuid REFERENCES people (id),
  created_at   timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (article_id, subject_type, subject_id, permission)
);
CREATE INDEX kb_acl_subject_idx ON kb_acl (subject_type, subject_id);
