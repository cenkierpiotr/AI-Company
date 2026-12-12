-- OIC-T02: rola, osobowosc i styl komunikacji w wersji profilu (1:1 z agent_profile_versions).
-- Tylko wartosci techniczne (kody, ton z CHECK, cechy w jsonb), bez danych osobowych.
-- Numeracja 0061 (zamiast 0044 z planu: 0043-0053 zajete przez M3).

CREATE TABLE agent_profile_style (
  version_id         uuid PRIMARY KEY REFERENCES agent_profile_versions (id),
  role_code          text NOT NULL CHECK (role_code ~ '^[a-z0-9_]{2,48}$'),
  tone               text NOT NULL CHECK (tone IN ('formal', 'neutral', 'warm', 'concise', 'direct')),
  -- cechy osobowosci i charakterystyczne zwroty: tablice tekstow znormalizowanych do malych liter
  traits             jsonb NOT NULL CHECK (jsonb_typeof(traits) = 'array' AND jsonb_array_length(traits) BETWEEN 2 AND 8),
  phrases            jsonb NOT NULL CHECK (jsonb_typeof(phrases) = 'array' AND jsonb_array_length(phrases) BETWEEN 1 AND 8),
  formality          numeric(3, 2) NOT NULL CHECK (formality BETWEEN 0 AND 1),
  avg_sentence_words smallint NOT NULL CHECK (avg_sentence_words BETWEEN 1 AND 80),
  created_at         timestamptz NOT NULL DEFAULT now()
);

REVOKE UPDATE, DELETE, TRUNCATE ON agent_profile_style FROM app_rw;
