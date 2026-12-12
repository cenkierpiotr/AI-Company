-- W53 Task 2: wzmianki z monitoringu mediow (naglowki publiczne). Idempotencja po external_id; sygnal kryzysowy liczony z negatywnych wzmianek.

CREATE TABLE pr_media_mentions (
  id          uuid PRIMARY KEY,
  external_id text NOT NULL UNIQUE CHECK (length(external_id) BETWEEN 1 AND 200),
  source      text NOT NULL CHECK (length(source) BETWEEN 1 AND 200),
  headline    text NOT NULL CHECK (length(headline) BETWEEN 1 AND 500),
  sentiment   text NOT NULL CHECK (sentiment IN ('positive', 'neutral', 'negative')),
  seen_at     timestamptz NOT NULL
);
CREATE INDEX pr_media_mentions_negative_idx ON pr_media_mentions (seen_at) WHERE sentiment = 'negative';

GRANT SELECT, INSERT ON pr_media_mentions TO app_rw;
