-- 0596: klasa ryzyka agenta (kill switch: engage critical wymaga kodu aprobaty) i normalizacja target_id.
ALTER TABLE agents
  ADD COLUMN IF NOT EXISTS risk_class text NOT NULL DEFAULT 'medium'
  CHECK (risk_class IN ('low', 'medium', 'critical'));

-- Normalizacja istniejących aktywnych switchy agent/connector (trim + małe litery),
-- z pominięciem wierszy, które po normalizacji zderzyłyby się z unikalnym indeksem.
UPDATE kill_switches k
SET target_id = lower(btrim(k.target_id))
WHERE k.released_at IS NULL
  AND k.scope IN ('agent', 'connector')
  AND k.target_id IS DISTINCT FROM lower(btrim(k.target_id))
  AND NOT EXISTS (
    SELECT 1 FROM kill_switches o
    WHERE o.released_at IS NULL AND o.scope = k.scope AND o.id <> k.id
      AND o.target_id = lower(btrim(k.target_id)));
