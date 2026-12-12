-- W53 B+R: rejestr projektow badawczo-rozwojowych. Idempotentny po kodzie projektu.
-- Tresci sa tekstami firmowymi (bez danych osobowych). Konwencja repo: bez RLS (uprawnienia kolumnowe dla app_rw).

CREATE TABLE rd_projects (
  id         uuid PRIMARY KEY,
  code       text NOT NULL UNIQUE CHECK (length(code) BETWEEN 1 AND 40),
  title      text NOT NULL CHECK (length(title) BETWEEN 1 AND 200),
  summary    text NOT NULL DEFAULT '' CHECK (length(summary) <= 2000),
  created_by uuid NOT NULL,
  created_at timestamptz NOT NULL
);

GRANT SELECT, INSERT ON rd_projects TO app_rw;
