-- W50 Task 1: rejestr ryzyk (ISO 31000) i apetyt na ryzyko. Skale 1-5 bez jednostek; ocena = prawdopodobienstwo x wplyw
-- (kolumna wyliczana). Bez danych osobowych: wlasciciel to uuid osoby z org. Dubel (wlasciciel, kategoria, tytul) jest niemozliwy.
-- Konwencja repo: bez RLS (uprawnienia kolumnowe dla app_rw). Brak DELETE: ryzyka sie zamyka, nie kasuje.

CREATE TABLE risk_register (
  id          uuid PRIMARY KEY,
  title       text NOT NULL CHECK (length(title) BETWEEN 1 AND 200),
  category    text NOT NULL CHECK (category IN ('strategic', 'operational', 'financial', 'compliance', 'it', 'legal')),
  owner_id    uuid NOT NULL,
  likelihood  smallint CHECK (likelihood BETWEEN 1 AND 5),
  impact      smallint CHECK (impact BETWEEN 1 AND 5),
  score       smallint GENERATED ALWAYS AS (likelihood * impact) STORED,
  status      text NOT NULL DEFAULT 'identified' CHECK (status IN ('identified', 'assessed', 'treatment_proposed', 'treated', 'accepted', 'closed')),
  treatment   text CHECK (treatment IN ('mitigate', 'transfer', 'avoid', 'accept')),
  decided_by  uuid,
  created_at  timestamptz NOT NULL,
  updated_at  timestamptz NOT NULL,
  CHECK ((likelihood IS NULL) = (impact IS NULL)),
  CHECK (status IN ('identified', 'closed') OR likelihood IS NOT NULL)
);
CREATE UNIQUE INDEX risk_register_owner_category_title_uq ON risk_register (owner_id, category, lower(title));
CREATE INDEX risk_register_score_idx ON risk_register (score) WHERE status <> 'closed';

CREATE TABLE risk_appetite (
  category  text PRIMARY KEY CHECK (category IN ('strategic', 'operational', 'financial', 'compliance', 'it', 'legal')),
  max_score smallint NOT NULL CHECK (max_score BETWEEN 1 AND 25),
  set_by    uuid NOT NULL,
  set_at    timestamptz NOT NULL
);

GRANT SELECT, INSERT ON risk_register, risk_appetite TO app_rw;
GRANT UPDATE (likelihood, impact, status, treatment, decided_by, updated_at) ON risk_register TO app_rw;
GRANT UPDATE (max_score, set_by, set_at) ON risk_appetite TO app_rw;
