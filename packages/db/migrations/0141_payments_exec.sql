-- M6-T02: platnosci w trybie execute. Zatwierdzenia (zasada czterech oczu), limity, znani beneficjenci i
-- rejestr wykonan. Wykonanie wylacznie po zatwierdzeniu czlowieka i przy wlaczonym execute w connector_modes.
-- IBAN tylko jako hash (SHA-256 hex). Kwoty w groszach (PLN).

CREATE TABLE payment_approvals (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  draft_id           uuid NOT NULL REFERENCES payment_drafts (id),
  approver_person_id uuid NOT NULL,
  approved_at        timestamptz NOT NULL DEFAULT now(),
  -- ta sama osoba nie zatwierdzi dwa razy tego samego szkicu
  UNIQUE (draft_id, approver_person_id)
);
CREATE INDEX payment_approvals_draft_idx ON payment_approvals (draft_id);

CREATE TABLE payment_limits (
  scope               text PRIMARY KEY CHECK (scope ~ '^[a-z0-9_:.-]{1,64}$'),
  daily_limit         bigint NOT NULL CHECK (daily_limit > 0),
  per_tx_limit        bigint NOT NULL CHECK (per_tx_limit > 0),
  two_person_threshold bigint NOT NULL DEFAULT 1000000 CHECK (two_person_threshold > 0),
  CHECK (per_tx_limit <= daily_limit)
);

CREATE TABLE known_beneficiaries (
  iban_hash     text PRIMARY KEY CHECK (iban_hash ~ '^[0-9a-f]{64}$'),
  first_seen_at timestamptz NOT NULL DEFAULT now(),
  approved_by   uuid NOT NULL
);

CREATE TABLE payment_executions (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  draft_id        uuid NOT NULL REFERENCES payment_drafts (id),
  amount_minor    bigint NOT NULL CHECK (amount_minor > 0),
  status          text NOT NULL DEFAULT 'pending' CHECK (status IN ('held', 'pending', 'executed', 'cancelled', 'failed')),
  idempotency_key text NOT NULL CHECK (idempotency_key ~ '^[0-9a-f]{64}$'),
  external_ref    text CHECK (external_ref IS NULL OR length(external_ref) BETWEEN 1 AND 128),
  held_reason     text CHECK (held_reason IS NULL OR held_reason ~ '^[a-z0-9_]{1,64}$'),
  compensated_by  uuid,
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now(),
  CHECK ((status = 'held') = (held_reason IS NOT NULL))
);
-- Jedna aktywna realizacja na szkic i na klucz idempotencji.
CREATE UNIQUE INDEX payment_executions_active_draft_uq ON payment_executions (draft_id) WHERE status NOT IN ('held', 'cancelled', 'failed');
CREATE UNIQUE INDEX payment_executions_idem_uq ON payment_executions (idempotency_key) WHERE status <> 'held';
CREATE INDEX payment_executions_day_idx ON payment_executions (created_at);

GRANT SELECT, INSERT ON payment_approvals TO app_rw;
GRANT SELECT ON payment_limits TO app_rw;
GRANT SELECT, INSERT ON known_beneficiaries TO app_rw;
GRANT SELECT, INSERT ON payment_executions TO app_rw;
GRANT UPDATE (status, external_ref, held_reason, compensated_by, updated_at) ON payment_executions TO app_rw;
