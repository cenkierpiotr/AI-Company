-- W21: trwały rejestr wyników regresji zmian promptow (runner W20, M2-T06).
-- Jeden wiersz na przypadek: encja w ksztalcie `procedure:<uuid>:step:<n>` (jak w eval_corrections),
-- hashe sha256 hex, bez tresci (brak PII). Przebieg = komplet wierszy z tym samym created_at
-- (wszystkie wkladane w jednej transakcji).

CREATE TABLE regression_results (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  prompt_change_id uuid NOT NULL REFERENCES prompt_changes (id) ON DELETE CASCADE,
  entity           text NOT NULL CHECK (entity ~ '^[A-Za-z0-9_.:-]{1,120}$'),
  expected_hash    text NOT NULL CHECK (expected_hash ~ '^[0-9a-f]{64}$'),
  actual_hash      text CHECK (actual_hash ~ '^[0-9a-f]{64}$'),
  passed           boolean NOT NULL,
  model            text CHECK (model IS NULL OR model ~ '^[A-Za-z0-9_.:-]{1,120}$'),
  created_at       timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX regression_results_change_idx ON regression_results (prompt_change_id, created_at DESC);
GRANT SELECT, INSERT ON regression_results TO app_rw;
