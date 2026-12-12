-- Przelaczniki opcjonalnych integracji (feature settings). Domyslnie wszystko WYLACZONE (brak wiersza = OFF).
-- Wlaczane przez admina (API /api/settings/features, panel), kazda zmiana audytowana (settings.feature.changed).
-- Tabela globalna instancji (jak instance_settings): bez tenancy/RLS. Zapis: INSERT + kolumnowy UPDATE (model 0540).
CREATE TABLE feature_settings (
  key        text PRIMARY KEY CHECK (key ~ '^[a-z][a-z0-9_]{1,62}$'),
  enabled    boolean NOT NULL DEFAULT false,
  config     jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(config) = 'object'),
  updated_by uuid REFERENCES user_accounts (id),
  updated_at timestamptz NOT NULL DEFAULT now()
);

GRANT UPDATE (enabled, config, updated_by, updated_at) ON feature_settings TO app_rw;
