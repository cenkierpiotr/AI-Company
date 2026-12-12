-- W48 Task 1: profil firmy (singleton). Tryb jednoosobowy (solo_mode) dotyczy wylacznie profilu mikro.
-- Konwencja repo: bez RLS (uprawnienia kolumnowe dla app_rw). Bez danych osobowych (updated_by to odnosnik uuid).

CREATE TABLE company_profile (
  id         smallint PRIMARY KEY CHECK (id = 1),
  profile    text NOT NULL CHECK (profile IN ('micro', 'small', 'medium', 'large')),
  solo_mode  boolean NOT NULL DEFAULT false,
  updated_at timestamptz NOT NULL,
  updated_by uuid NOT NULL,
  CHECK (NOT solo_mode OR profile = 'micro')
);

GRANT SELECT, INSERT ON company_profile TO app_rw;
GRANT UPDATE (profile, solo_mode, updated_at, updated_by) ON company_profile TO app_rw;
