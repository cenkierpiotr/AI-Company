-- W47 Task 6: rekrutacja (stanowiska, kandydaci, rozmowy). Dane osobowe kandydata leza WYLACZNIE w pii_vault;
-- tu tylko odnosnik `person_ref` (uuid), podstawa prawna i termin retencji. Po retencji lub wniosku RODO o usuniecie
-- odnosnik jest zerowany, a status = 'anonymized'. Rekomendacja agenta jest kodem, nie decyzja (zatrudnienie tylko przez czlowieka).
-- Konwencja repo: bez RLS (uprawnienia kolumnowe dla app_rw).

CREATE TABLE hr_positions (
  id         uuid PRIMARY KEY,
  title      text NOT NULL CHECK (length(title) BETWEEN 1 AND 200),
  status     text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'closed')),
  opened_at  timestamptz NOT NULL
);

CREATE TABLE hr_candidates (
  id              uuid PRIMARY KEY,
  position_id     uuid NOT NULL REFERENCES hr_positions (id),
  person_ref      uuid,
  legal_basis     text NOT NULL CHECK (legal_basis IN ('consent', 'pre_contract', 'legitimate_interest')),
  retention_until timestamptz NOT NULL,
  status          text NOT NULL DEFAULT 'registered' CHECK (status IN ('registered', 'screened', 'interview', 'offer_proposed', 'rejected', 'hired', 'anonymized')),
  recommendation  text CHECK (recommendation IN ('advance', 'hold', 'reject')),
  decided_by      uuid,
  registered_at   timestamptz NOT NULL,
  anonymized_at   timestamptz,
  CHECK ((status = 'anonymized') = (person_ref IS NULL))
);
-- Idempotencja: ta sama osoba na to samo stanowisko = jeden kandydat.
CREATE UNIQUE INDEX hr_candidates_position_person_uq ON hr_candidates (position_id, person_ref) WHERE person_ref IS NOT NULL;
CREATE INDEX hr_candidates_retention_idx ON hr_candidates (retention_until) WHERE status <> 'anonymized' AND status <> 'hired';

CREATE TABLE hr_interviews (
  id           uuid PRIMARY KEY,
  candidate_id uuid NOT NULL REFERENCES hr_candidates (id),
  slot_at      timestamptz NOT NULL,
  status       text NOT NULL DEFAULT 'scheduled' CHECK (status IN ('scheduled', 'cancelled')),
  created_at   timestamptz NOT NULL,
  UNIQUE (candidate_id, slot_at)
);

GRANT SELECT, INSERT ON hr_positions, hr_candidates, hr_interviews TO app_rw;
GRANT UPDATE (status) ON hr_positions TO app_rw;
GRANT UPDATE (person_ref, status, recommendation, decided_by, anonymized_at) ON hr_candidates TO app_rw;
GRANT UPDATE (status) ON hr_interviews TO app_rw;
