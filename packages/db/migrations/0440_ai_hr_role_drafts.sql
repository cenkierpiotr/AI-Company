-- W8: szkice rol z wywiadu SIPOC (AI HR). Szkic to propozycja; zatrudnienie wymaga zatwierdzenia czlowieka (ADR-0014).
-- Tabela nie zawiera danych osobowych (rola, proces, odniesienie do wlasciciela jako etykieta).

CREATE TABLE ai_hr_role_drafts (
  id                uuid PRIMARY KEY,
  fingerprint       text NOT NULL CHECK (fingerprint ~ '^[0-9a-f]{64}$'),
  status            text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'pending_approval', 'hired')),
  interview         jsonb NOT NULL,
  content           jsonb NOT NULL,
  team_id           uuid,
  intent_id         uuid,
  hired_identity_id uuid,
  created_by        text NOT NULL CHECK (length(created_by) BETWEEN 1 AND 120),
  created_at        timestamptz NOT NULL,
  updated_at        timestamptz NOT NULL,
  CHECK ((status = 'hired') = (hired_identity_id IS NOT NULL)),
  CHECK (status = 'draft' OR intent_id IS NOT NULL)
);
CREATE UNIQUE INDEX ai_hr_role_drafts_fingerprint_uq ON ai_hr_role_drafts (fingerprint);

GRANT SELECT, INSERT ON ai_hr_role_drafts TO app_rw;
GRANT UPDATE (status, team_id, intent_id, hired_identity_id, updated_at) ON ai_hr_role_drafts TO app_rw;
