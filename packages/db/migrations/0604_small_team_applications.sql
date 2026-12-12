-- ADR-0027: zapis zastosowania presetu "AI do wsparcia szefa" wraz z rekomendacja kreatora "Kogo Ci brakuje".
-- Tabela tylko do dopisywania (SELECT, INSERT). Nie zawiera danych osobowych: odpowiedzi tak/nie, kody rol, identyfikatory szkicow.

CREATE TABLE small_team_applications (
  id           uuid PRIMARY KEY,
  fingerprint  text NOT NULL CHECK (fingerprint ~ '^[0-9a-f]{64}$'),
  preset       text NOT NULL CHECK (preset IN ('boss_support')),
  answers      jsonb,
  role_codes   jsonb NOT NULL,
  hr_draft_ids jsonb NOT NULL,
  applied_by   text NOT NULL CHECK (length(applied_by) BETWEEN 1 AND 120),
  applied_at   timestamptz NOT NULL
);
CREATE UNIQUE INDEX small_team_applications_fingerprint_uq ON small_team_applications (fingerprint);

GRANT SELECT, INSERT ON small_team_applications TO app_rw;
