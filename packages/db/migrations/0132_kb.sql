-- M5-T04: baza wiedzy KCS v6 (artykuly, wersje, chunki z embeddingiem, wyszukiwanie hybrydowe).
-- Publikacja wymaga recenzji czlowieka (reviewed_by_person_id, kind=human). Tresc zrodlowa agenta jest oznaczana taintem.
-- Wymiar wektora 1024 zgodny z instance_settings.embedding_dim (0001_core.sql).

CREATE TABLE kb_articles (
  id                    uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  slug                  text NOT NULL UNIQUE CHECK (slug ~ '^[a-z0-9-]{1,80}$'),
  title                 text NOT NULL CHECK (length(title) BETWEEN 1 AND 300),
  body                  text NOT NULL,
  state                 text NOT NULL DEFAULT 'draft' CHECK (state IN ('draft', 'in_review', 'published', 'retired')),
  trust                 text NOT NULL DEFAULT 'untrusted' CHECK (trust IN ('trusted', 'untrusted')),
  author_person_id      uuid NOT NULL REFERENCES people (id),
  reviewed_by_person_id uuid REFERENCES people (id),
  published_at          timestamptz,
  created_at            timestamptz NOT NULL DEFAULT now(),
  updated_at            timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT kb_published_needs_review CHECK (
    state <> 'published' OR (reviewed_by_person_id IS NOT NULL AND published_at IS NOT NULL AND trust = 'trusted')
  )
);
CREATE INDEX kb_articles_state_idx ON kb_articles (state);

CREATE TABLE kb_article_versions (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  article_id  uuid NOT NULL REFERENCES kb_articles (id),
  version_num integer NOT NULL CHECK (version_num >= 1),
  body        text NOT NULL,
  created_by  uuid NOT NULL REFERENCES people (id),
  created_at  timestamptz NOT NULL DEFAULT now(),
  UNIQUE (article_id, version_num)
);

CREATE TABLE kb_chunks (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  article_id  uuid NOT NULL REFERENCES kb_articles (id) ON DELETE CASCADE,
  chunk_idx   integer NOT NULL CHECK (chunk_idx >= 0),
  content     text NOT NULL,
  embedding   vector(1024),
  tsv         tsvector GENERATED ALWAYS AS (to_tsvector('simple', content)) STORED,
  UNIQUE (article_id, chunk_idx)
);
CREATE INDEX kb_chunks_tsv_idx ON kb_chunks USING gin (tsv);
CREATE INDEX kb_chunks_embedding_idx ON kb_chunks USING hnsw (embedding vector_cosine_ops);

CREATE TABLE kb_embed_queue (
  article_id uuid PRIMARY KEY REFERENCES kb_articles (id) ON DELETE CASCADE,
  queued_at  timestamptz NOT NULL DEFAULT now(),
  attempts   integer NOT NULL DEFAULT 0
);

REVOKE DELETE ON kb_article_versions FROM app_rw;
REVOKE UPDATE ON kb_article_versions FROM app_rw;
