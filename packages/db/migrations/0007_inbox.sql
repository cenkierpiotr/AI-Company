-- M0-T16: inbox człowieka (zatwierdzenia) ze strefami uwagi.
-- Decyzja w M0 kończy się wyłącznie jako szkic zatwierdzony do dalszej obsługi (approved_draft) albo odrzucenie.
-- Kolumna preview to metadane techniczne (typ intencji, agent), bez treści wiadomości i bez PII.
-- Edytowana treść i uzasadnienie decyzji leżą w pii_vault (decision_pii_ref), nie tutaj.
CREATE TABLE approvals (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  intent_id       uuid NOT NULL REFERENCES intents (id),
  task_id         uuid REFERENCES tasks (id),
  zone            text NOT NULL CHECK (zone IN ('routine', 'attention', 'critical')),
  preview         jsonb NOT NULL DEFAULT '{}'::jsonb,
  status          text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved_draft', 'rejected')),
  approver_id     uuid REFERENCES user_accounts (id),
  decision_pii_ref uuid REFERENCES pii_vault (id),
  created_at      timestamptz NOT NULL DEFAULT now(),
  decided_at      timestamptz,
  UNIQUE (intent_id),
  CONSTRAINT approvals_decision_complete CHECK (
    (status = 'pending' AND approver_id IS NULL AND decided_at IS NULL)
    OR (status <> 'pending' AND approver_id IS NOT NULL AND decided_at IS NOT NULL)
  )
);

CREATE INDEX approvals_status_idx ON approvals (status, created_at);

-- Widok dla API inboxu: pozycja razem z typem intencji.
CREATE VIEW inbox_items AS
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
  a.preview ->> 'agent_id' AS agent_id
FROM approvals a
JOIN intents i ON i.id = a.intent_id;

GRANT SELECT, INSERT, UPDATE, DELETE ON approvals TO app_rw;
GRANT SELECT ON inbox_items TO app_rw;
