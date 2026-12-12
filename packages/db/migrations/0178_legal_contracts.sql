-- W47 Task 5: dzial prawny. Projekty umow z szablonu (tresc syntetyczna, bez PII: strony jako referencje), wynik kontroli klauzul.
-- Idempotencja: dedup_key = sha256(szablon + zmienne), to samo zgloszenie dwa razy nie tworzy dwoch umow.
CREATE TABLE legal_contracts (
  id          uuid PRIMARY KEY,
  template_id text NOT NULL CHECK (template_id ~ '^[a-z0-9_-]{1,64}$'),
  dedup_key   text NOT NULL UNIQUE CHECK (dedup_key ~ '^[0-9a-f]{64}$'),
  title       text NOT NULL CHECK (char_length(title) BETWEEN 1 AND 200),
  body        text NOT NULL CHECK (char_length(body) <= 40000),
  status      text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'deviations', 'ready', 'sign_requested', 'signed')),
  author_kind text NOT NULL CHECK (author_kind IN ('human', 'agent')),
  author_id   text NOT NULL CHECK (author_id ~ '^[A-Za-z0-9_:-]{1,64}$'),
  deviations  jsonb NOT NULL DEFAULT '[]'::jsonb,
  created_at  timestamptz NOT NULL
);
CREATE INDEX legal_contracts_status_idx ON legal_contracts (status);

GRANT SELECT, INSERT ON legal_contracts TO app_rw;
GRANT UPDATE (body, status, deviations) ON legal_contracts TO app_rw;
