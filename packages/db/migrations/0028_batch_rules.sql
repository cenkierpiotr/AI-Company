-- M2-T08: Batch Approvals wg regul deterministycznych (bez LLM). Reguly tworzy wylacznie admin (egzekwowane w core).
-- Paczka obejmuje tylko pozycje z taintem trusted; wlasciwosc ta nie jest konfigurowalna regula.
CREATE TABLE batch_rules (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  intent_type      text NOT NULL,
  max_amount_minor bigint NOT NULL CHECK (max_amount_minor >= 0),
  whitelist        jsonb NOT NULL DEFAULT '[]',
  created_by       uuid NOT NULL REFERENCES user_accounts(id),
  created_at       timestamptz NOT NULL DEFAULT now(),
  UNIQUE (intent_type)
);

GRANT SELECT, INSERT ON batch_rules TO app_rw;

-- Odsetek zatwierdzen bez edycji per proces (typ intencji). Metryka zbiorcza: brak kolumny osoby (zal. III pkt 4).
CREATE OR REPLACE VIEW process_edit_free_rate AS
SELECT
  i.type AS intent_type,
  count(*) FILTER (WHERE m.outcome IN ('approved', 'edited')) AS decided,
  count(*) FILTER (WHERE m.outcome = 'approved') AS edit_free
FROM decision_metrics m
JOIN approvals a ON a.id = m.approval_id
JOIN intents i ON i.id = a.intent_id
WHERE m.control_item = false
GROUP BY i.type;

GRANT SELECT ON process_edit_free_rate TO app_rw;
