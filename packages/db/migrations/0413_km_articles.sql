-- W53 Task 8: zarzadzanie wiedza. Artykul wiedzy to szkic; publikacja po decyzji czlowieka innego niz autor. Wlasciciel to uuid (bez danych osobowych).

CREATE TABLE km_articles (
  id          uuid PRIMARY KEY,
  slug        text NOT NULL CHECK (slug ~ '^[a-z0-9][a-z0-9-]{0,79}$'),
  title       text NOT NULL CHECK (length(title) BETWEEN 1 AND 200),
  body        text NOT NULL CHECK (length(body) BETWEEN 1 AND 20000),
  owner_ref   uuid NOT NULL,
  review_due  text NOT NULL CHECK (review_due ~ '^\d{4}-\d{2}-\d{2}$'),
  status     text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'pending_approval', 'approved', 'rejected', 'done')),
  drafted_by uuid NOT NULL,
  decided_by uuid,
  created_at timestamptz NOT NULL,
  decided_at timestamptz,
  done_at    timestamptz,
  CHECK (decided_by IS NULL OR decided_by <> drafted_by),
  CHECK ((decided_by IS NULL) = (decided_at IS NULL)),
  CHECK (status <> 'done' OR done_at IS NOT NULL)
);
CREATE UNIQUE INDEX km_articles_slug_uq ON km_articles (slug) WHERE status <> 'rejected';

GRANT SELECT, INSERT ON km_articles TO app_rw;
GRANT UPDATE (status, decided_by, decided_at, done_at) ON km_articles TO app_rw;
