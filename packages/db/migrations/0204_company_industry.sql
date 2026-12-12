-- W48 Industry: wybrana branza firmy (singleton). Pakiety branzowe leza w industry/*.yaml (dane, nie schemat).
-- Konwencja repo: bez RLS (uprawnienia kolumnowe dla app_rw). Bez danych osobowych (updated_by to odnosnik uuid).

CREATE TABLE company_industry (
  id         smallint PRIMARY KEY CHECK (id = 1),
  industry   text NOT NULL CHECK (industry IN ('services_it', 'commerce', 'manufacturing', 'construction', 'healthcare', 'finance', 'education', 'ngo')),
  updated_at timestamptz NOT NULL,
  updated_by uuid NOT NULL
);

GRANT SELECT, INSERT ON company_industry TO app_rw;
GRANT UPDATE (industry, updated_at, updated_by) ON company_industry TO app_rw;
