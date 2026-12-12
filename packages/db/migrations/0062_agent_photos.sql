-- OIC-T03: zdjecie profilowe agenta generowane WYLACZNIE przez API Omniusa (ADR-0013).
-- Wiersz powstaje przy zleceniu (requested), webhook z podpisem X-Nexus-Signature domyka go (ready/failed).
-- Brak zdjecia nie blokuje modulu: status fallback = awatar neutralny z etykieta AI.
-- Tylko wartosci techniczne (id zadania Omniusa, sciezka zasobu, hash, kody z CHECK), bez danych osobowych.

CREATE TABLE agent_photos (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  identity_id     uuid NOT NULL REFERENCES agent_identities (id),
  omnius_job_id   text NOT NULL UNIQUE CHECK (omnius_job_id ~ '^[A-Za-z0-9_-]{4,128}$'),
  status          text NOT NULL DEFAULT 'requested' CHECK (status IN ('requested', 'ready', 'failed', 'fallback')),
  -- etykieta AI jest obowiazkowa (art. 50 AI Act), kod stalej etykiety
  ai_label        text NOT NULL DEFAULT 'ai_generated' CHECK (ai_label = 'ai_generated'),
  asset_ref       text CHECK (asset_ref IS NULL OR length(asset_ref) BETWEEN 1 AND 512),
  asset_sha256    text CHECK (asset_sha256 IS NULL OR asset_sha256 ~ '^[0-9a-f]{64}$'),
  failure_code    text CHECK (failure_code IS NULL OR failure_code ~ '^[a-z0-9_]{2,48}$'),
  requested_at    timestamptz NOT NULL DEFAULT now(),
  completed_at    timestamptz,
  CHECK (status <> 'ready' OR (asset_ref IS NOT NULL AND asset_sha256 IS NOT NULL AND completed_at IS NOT NULL))
);
CREATE INDEX agent_photos_identity_idx ON agent_photos (identity_id, requested_at DESC);

REVOKE DELETE, TRUNCATE ON agent_photos FROM app_rw;
