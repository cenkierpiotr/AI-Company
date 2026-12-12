-- Domyslny tryb akceptacji (ADR-0025). Istniejace instancje (sa dane uzytkownikow lub intencji) migruja na require_approval,
-- czyli zachowanie dotychczasowe (tryb szkicu). Nowe, puste instalacje startuja z auto (preset Pelna swoboda; platnosci,
-- deklaracje podatkowe i usuwanie danych zawsze wymagaja akceptacji, wiec auto tam nie obowiazuje bez jawnej zgody).
-- Flaga approval_policies to wylacznik awaryjny: OFF przywraca tryb szkicu w calosci (preset Ostrozny).
INSERT INTO instance_settings (key, value)
SELECT 'approval_default_mode',
       CASE WHEN EXISTS (SELECT 1 FROM user_accounts) OR EXISTS (SELECT 1 FROM intents)
            THEN '"require_approval"'::jsonb ELSE '"auto"'::jsonb END;

INSERT INTO feature_settings (key, enabled) VALUES ('approval_policies', true);

-- Dla istniejacej instancji jawny wiersz instance = require_approval (widoczny w macierzy, audytowalny).
WITH ins AS (
  INSERT INTO approval_policies (scope, mode, set_by, reason)
  SELECT 'instance', 'require_approval', 'system:migration', 'Migracja 0601: zachowanie dotychczasowe (tryb szkicu)'
  WHERE (SELECT value FROM instance_settings WHERE key = 'approval_default_mode') = '"require_approval"'::jsonb
  RETURNING id, version
)
INSERT INTO approval_policy_history (policy_id, version, change_kind, snapshot, changed_by, reason)
SELECT id, version, 'migration', '{"scope":"instance","mode":"require_approval"}'::jsonb, 'system:migration', 'Migracja 0601'
FROM ins;
