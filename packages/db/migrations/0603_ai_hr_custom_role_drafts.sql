-- ADR-0026: projekty person wlasnych rol (agent HR + LLM albo szablon). Projekt to propozycja; aktywacja wymaga akceptacji czlowieka.
-- Tabela nie zawiera danych osobowych (opis roli, obowiazki, odniesienie do przelozonego jako etykieta); wejscie jest skanowane detektorem PII.

CREATE TABLE ai_hr_custom_role_drafts (
  id              uuid PRIMARY KEY,
  fingerprint     text NOT NULL CHECK (fingerprint ~ '^[0-9a-f]{64}$'),
  status          text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'approved', 'rejected')),
  request         jsonb NOT NULL,
  project         jsonb NOT NULL,
  source          text NOT NULL CHECK (source IN ('llm', 'template')),
  warnings        jsonb NOT NULL DEFAULT '[]'::jsonb,
  created_by      text NOT NULL CHECK (length(created_by) BETWEEN 1 AND 120),
  created_at      timestamptz NOT NULL,
  updated_at      timestamptz NOT NULL,
  decided_by      text CHECK (decided_by IS NULL OR length(decided_by) BETWEEN 1 AND 120),
  decided_at      timestamptz,
  decision_reason text CHECK (decision_reason IS NULL OR length(decision_reason) <= 500),
  CHECK ((status = 'draft') = (decided_by IS NULL AND decided_at IS NULL))
);
CREATE UNIQUE INDEX ai_hr_custom_role_drafts_fingerprint_uq ON ai_hr_custom_role_drafts (fingerprint);

GRANT SELECT, INSERT ON ai_hr_custom_role_drafts TO app_rw;
GRANT UPDATE (status, updated_at, decided_by, decided_at, decision_reason) ON ai_hr_custom_role_drafts TO app_rw;
