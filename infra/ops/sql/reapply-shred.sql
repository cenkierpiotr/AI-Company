-- Ponowne zastosowanie shred_log po odtworzeniu z kopii (ADR-0003).
-- Wpisy z pliku skumulowanego są wcześniej wczytane do tabeli tymczasowej shred_import
-- (subject_id, key_id, destroyed_at) w tej samej sesji psql.
INSERT INTO shred_log (subject_id, key_id, destroyed_at)
SELECT subject_id, key_id, destroyed_at FROM shred_import
ON CONFLICT (subject_id, key_id) DO NOTHING;

-- Zerujemy wrapped_key każdej osoby z wpisem w shred_log; zwracamy liczbę wpisów w rejestrze.
UPDATE subject_keys k
SET wrapped_key = NULL,
    destroyed_at = COALESCE(k.destroyed_at, s.destroyed_at)
FROM shred_log s
WHERE k.subject_id = s.subject_id AND k.key_id = s.key_id AND k.wrapped_key IS NOT NULL;

SELECT count(*) AS shred_total FROM shred_log;
