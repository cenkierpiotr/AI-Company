-- M2-T02: karty stanowiskowe i macierz RACI jako dane.
-- Karty zawieraja tylko zakres obowiazkow, bez oceny osob (zal. III pkt 4).

CREATE TABLE job_cards (
  id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  position_id         uuid NOT NULL REFERENCES positions (id),
  scope               text NOT NULL,
  responsibilities    jsonb NOT NULL DEFAULT '[]',
  permissions         jsonb NOT NULL DEFAULT '[]',
  approval_thresholds jsonb NOT NULL DEFAULT '[]',
  kpis                jsonb NOT NULL DEFAULT '[]',
  version             integer NOT NULL DEFAULT 1 CHECK (version >= 1),
  created_at          timestamptz NOT NULL DEFAULT now(),
  UNIQUE (position_id, version)
);

CREATE TABLE raci (
  process_def_id uuid NOT NULL REFERENCES process_definitions (id) ON DELETE CASCADE,
  position_id    uuid NOT NULL REFERENCES positions (id),
  role           char(1) NOT NULL CHECK (role IN ('R', 'A', 'C', 'I')),
  PRIMARY KEY (process_def_id, position_id, role)
);

-- Najwyzej jedna rola A na proces (brak A wylapuje walidator aktywacji).
CREATE UNIQUE INDEX raci_single_accountable_idx ON raci (process_def_id) WHERE role = 'A';
CREATE INDEX raci_position_idx ON raci (position_id);
