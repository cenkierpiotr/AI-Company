-- W51 Task 7: wersje polityk i procedur. Tresc jest tylko odnosnikiem do magazynu (content_ref), bez tekstu w bazie.
-- Opublikowanie (published_by) wymaga czlowieka. Naraz jedna wersja otwarta (draft/proposed) i jedna opublikowana na dokument.

CREATE TABLE pol_versions (
  id           uuid PRIMARY KEY,
  document_id  uuid NOT NULL REFERENCES pol_documents (id),
  version      integer NOT NULL CHECK (version >= 1),
  content_ref  text NOT NULL CHECK (content_ref ~ '^[a-z0-9][a-z0-9/_.-]{0,199}$'),
  status       text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'proposed', 'published', 'superseded')),
  published_by uuid,
  published_at timestamptz,
  created_at   timestamptz NOT NULL,
  CHECK ((status IN ('published', 'superseded')) = (published_by IS NOT NULL)),
  CHECK ((published_by IS NULL) = (published_at IS NULL)),
  UNIQUE (document_id, version)
);
CREATE UNIQUE INDEX pol_versions_open_uq ON pol_versions (document_id) WHERE status IN ('draft', 'proposed');
CREATE UNIQUE INDEX pol_versions_published_uq ON pol_versions (document_id) WHERE status = 'published';

GRANT SELECT, INSERT ON pol_versions TO app_rw;
GRANT UPDATE (status, published_by, published_at) ON pol_versions TO app_rw;
