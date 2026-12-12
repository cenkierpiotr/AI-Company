-- W53 Task 8: pytania pracownikow do bazy wiedzy. Pytanie jest anonimowe (bez autora); odpowiedz wskazuje opublikowany artykul.

CREATE TABLE km_questions (
  id           uuid PRIMARY KEY,
  question     text NOT NULL UNIQUE CHECK (length(question) BETWEEN 1 AND 500),
  status       text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'answered')),
  article_slug text CHECK (article_slug IS NULL OR article_slug ~ '^[a-z0-9][a-z0-9-]{0,79}$'),
  created_at   timestamptz NOT NULL,
  answered_at  timestamptz,
  CHECK ((status = 'answered') = (article_slug IS NOT NULL)),
  CHECK ((status = 'answered') = (answered_at IS NOT NULL))
);

GRANT SELECT, INSERT ON km_questions TO app_rw;
GRANT UPDATE (status, article_slug, answered_at) ON km_questions TO app_rw;
