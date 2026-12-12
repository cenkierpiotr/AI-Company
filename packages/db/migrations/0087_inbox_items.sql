-- 0087_inbox_items: trwaly szkic pozycji inboxu i obsluga pozycji kontrolnych (H2).
-- Dotad tresc szkicu czytano z koperty intencji (intents.envelope), wiec pozycja kontrolna
-- (bez wlasnej intencji) nie mogla istniec w Postgresie i PgInboxStore ja pomijal.
-- Teraz szkic ma wlasny wiersz powiazany z approvals.id, niezalezny od koperty intencji.
CREATE TABLE inbox_drafts (
  approval_id uuid PRIMARY KEY REFERENCES approvals (id) ON DELETE CASCADE,
  intent_type text NOT NULL,
  taint       text NOT NULL DEFAULT 'untrusted' CHECK (taint IN ('trusted', 'internal', 'untrusted')),
  payload     jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at  timestamptz NOT NULL DEFAULT now()
);

-- Widok inboxu czyta typ szkicu z inbox_drafts, a gdy go nie ma (wiersze sprzed migracji),
-- z intencji. Kolejnosc i zestaw kolumn bez zmian wzgledem 0018 (CREATE OR REPLACE VIEW).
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
  COALESCE(d.intent_type, i.type) AS intent_type,
  i.requires_content_preview,
  a.preview ->> 'agent_id' AS agent_id,
  a.shown_at,
  a.audit_sample,
  a.control_item
FROM approvals a
JOIN intents i ON i.id = a.intent_id
LEFT JOIN inbox_drafts d ON d.approval_id = a.id;

CREATE INDEX inbox_drafts_created_idx ON inbox_drafts (created_at);

GRANT SELECT, INSERT, UPDATE, DELETE ON inbox_drafts TO app_rw;
