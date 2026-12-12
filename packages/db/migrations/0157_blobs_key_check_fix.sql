-- Naprawa CHECK klucza blobs dla baz, ktore zastosowaly 0126 ze starym regexem {1,512}
-- (Postgres dopuszcza maksymalnie 255 powtorzen, kazdy INSERT padal). Idempotentne.
ALTER TABLE blobs DROP CONSTRAINT IF EXISTS blobs_key_check;
ALTER TABLE blobs ADD CONSTRAINT blobs_key_check CHECK (length(key) BETWEEN 1 AND 512 AND key ~ '^[A-Za-z0-9_./:=-]+$');
