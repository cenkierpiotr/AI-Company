-- M1-T09: tarcie poznawcze przeciw rubber-stampingowi.
-- decision_metrics jest CELOWO bez kolumny osoby (brak approver_id/person_id): metryki są wyłącznie zbiorcze,
-- raportują jakość procesu, nie ludzi. Powiązanie z decydentem istnieje tylko w approvals/audycie.
ALTER TABLE approvals
  ADD COLUMN shown_at     timestamptz,
  ADD COLUMN audit_sample boolean NOT NULL DEFAULT false,
  ADD COLUMN control_item boolean NOT NULL DEFAULT false;

CREATE TABLE decision_metrics (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  approval_id       uuid NOT NULL UNIQUE REFERENCES approvals (id),
  zone              text NOT NULL CHECK (zone IN ('routine', 'attention', 'critical')),
  shown_at          timestamptz,
  decided_at        timestamptz NOT NULL,
  expanded_sections integer NOT NULL DEFAULT 0 CHECK (expanded_sections >= 0),
  outcome           text NOT NULL CHECK (outcome IN ('approved', 'edited', 'rejected', 'control_caught', 'control_missed')),
  control_item      boolean NOT NULL DEFAULT false,
  audit_sample      boolean NOT NULL DEFAULT false
);

CREATE INDEX decision_metrics_decided_idx ON decision_metrics (decided_at);

-- Widok inboxu rozszerzony o pola tarcia (kolumny dopisane na końcu, zgodnie z CREATE OR REPLACE VIEW).
CREATE OR REPLACE VIEW inbox_items AS
SELECT
  a.id,
  a.intent_id,
  a.task_id,
  a.zone,
  a.status,
  a.approver_id,
  a.created_at,
  a.decided_at,
  i.type AS intent_type,
  i.requires_content_preview,
  a.preview ->> 'agent_id' AS agent_id,
  a.shown_at,
  a.audit_sample,
  a.control_item
FROM approvals a
JOIN intents i ON i.id = a.intent_id;

GRANT SELECT, INSERT ON decision_metrics TO app_rw;
