-- M2-T04: matryca zastepstw i delegowanie uprawnien zatwierdzania.
-- Numer 0024 przydzielony zadaniu (plan: 0204). Dane osobowe nigdy tutaj: osoby tylko jako id,
-- powod w postaci kodu technicznego, opcjonalny opis wylacznie przez pii_vault (reason_ref).

CREATE TABLE delegations (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  from_person_id uuid NOT NULL,
  from_kind      text NOT NULL DEFAULT 'human' CHECK (from_kind = 'human'),
  to_person_id   uuid NOT NULL,
  to_kind        text NOT NULL DEFAULT 'human' CHECK (to_kind = 'human'),
  scope          text NOT NULL DEFAULT 'all' CHECK (scope IN ('all', 'critical', 'attention', 'routine')),
  valid_from     timestamptz NOT NULL,
  valid_to       timestamptz NOT NULL,
  reason_code    text NOT NULL CHECK (reason_code IN ('vacation', 'sick_leave', 'business_trip', 'other')),
  reason_ref     uuid,
  created_by     uuid NOT NULL,
  revoked_at     timestamptz,
  created_at     timestamptz NOT NULL DEFAULT now(),
  -- Zastepca i zastepowany to zawsze ludzie: agent nie moze dostac uprawnien zatwierdzania.
  FOREIGN KEY (from_person_id, from_kind) REFERENCES people (id, kind),
  FOREIGN KEY (to_person_id, to_kind) REFERENCES people (id, kind),
  CHECK (from_person_id <> to_person_id),
  CHECK (valid_to > valid_from)
);

CREATE INDEX delegations_to_idx ON delegations (to_person_id) WHERE revoked_at IS NULL;
CREATE INDEX delegations_from_idx ON delegations (from_person_id) WHERE revoked_at IS NULL;

GRANT SELECT, INSERT, UPDATE ON delegations TO app_rw;
