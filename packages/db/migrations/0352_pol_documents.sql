-- W51 Task 7: polityki i procedury firmy. Kod POL-nnn dla polityk, PRC-nnn dla procedur. Wlasciciel to odnosnik uuid.
-- Wycofanie to zmiana statusu (brak DELETE).

CREATE TABLE pol_documents (
  id         uuid PRIMARY KEY,
  code       text NOT NULL CHECK (code ~ '^(POL|PRC)-[0-9]{3}$'),
  kind       text NOT NULL CHECK (kind IN ('policy', 'procedure')),
  title      text NOT NULL CHECK (length(title) BETWEEN 1 AND 200),
  owner_ref  uuid NOT NULL,
  status     text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'retired')),
  created_at timestamptz NOT NULL,
  CHECK ((kind = 'policy') = (code LIKE 'POL-%')),
  UNIQUE (code)
);

GRANT SELECT, INSERT ON pol_documents TO app_rw;
GRANT UPDATE (status) ON pol_documents TO app_rw;
