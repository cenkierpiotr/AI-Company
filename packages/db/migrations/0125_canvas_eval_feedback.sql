-- M4-T07: trwale magazyny Shared Canvas i sprzezenia zwrotnego weryfikatorow (dotad in-memory).
-- canvas_documents: tresc pol wylacznie jako referencja do pii_vault (content_ref), wiec bez PII w kolumnach tekstowych;
-- wersjonowanie optymistyczne przez version (UPDATE ... WHERE version = baseVersion), blokada miekka z TTL.
-- eval_corrections: tylko hashe sha256 i kod powodu. prompt_changes: bramka zmian promptow (propozycja, regresja, czlowiek).

CREATE TABLE canvas_documents (
  id               text PRIMARY KEY CHECK (id ~ '^[A-Za-z0-9_.:-]{1,120}$'),
  version          integer NOT NULL DEFAULT 1 CHECK (version >= 1),
  locked_by        text CHECK (locked_by IS NULL OR locked_by ~ '^[A-Za-z0-9_.:-]{1,120}$'),
  lock_expires_at  timestamptz,
  content_ref      uuid NOT NULL REFERENCES pii_vault (id),
  created_at       timestamptz NOT NULL DEFAULT now(),
  updated_at       timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT canvas_documents_lock_pair CHECK ((locked_by IS NULL) = (lock_expires_at IS NULL))
);

GRANT SELECT, INSERT ON canvas_documents TO app_rw;
GRANT UPDATE (version, locked_by, lock_expires_at, content_ref, updated_at) ON canvas_documents TO app_rw;

CREATE TABLE eval_corrections (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  entity           text NOT NULL CHECK (entity ~ '^[A-Za-z0-9_.:-]{1,120}$'),
  before_hash      text NOT NULL CHECK (before_hash ~ '^[0-9a-f]{64}$'),
  after_hash       text NOT NULL CHECK (after_hash ~ '^[0-9a-f]{64}$'),
  reason_code      text NOT NULL CHECK (reason_code IN ('tone', 'facts', 'compliance', 'length', 'personalization', 'other')),
  usable_for_eval  boolean NOT NULL DEFAULT true,
  created_at       timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT eval_corrections_changed CHECK (before_hash <> after_hash)
);

CREATE INDEX eval_corrections_usable_idx ON eval_corrections (created_at) WHERE usable_for_eval;
GRANT SELECT, INSERT ON eval_corrections TO app_rw;

CREATE TABLE prompt_changes (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  prompt_id         text NOT NULL CHECK (prompt_id ~ '^[A-Za-z0-9_.:-]{1,120}$'),
  new_hash          text NOT NULL CHECK (new_hash ~ '^[0-9a-f]{64}$'),
  proposed_by       text NOT NULL CHECK (proposed_by ~ '^[A-Za-z0-9_.:-]{1,120}$'),
  status            text NOT NULL DEFAULT 'proposed' CHECK (status IN ('proposed', 'active')),
  regression_passed boolean,
  approved_by       text CHECK (approved_by IS NULL OR approved_by ~ '^[A-Za-z0-9_.:-]{1,120}$'),
  created_at        timestamptz NOT NULL DEFAULT now(),
  activated_at      timestamptz,
  -- Aktywna zmiana ma zawsze zdany przebieg regresji i zatwierdzenie czlowieka (bramka nie do obejscia z aplikacji).
  CONSTRAINT prompt_changes_active_gate CHECK (
    status = 'proposed' OR (regression_passed IS TRUE AND approved_by IS NOT NULL AND activated_at IS NOT NULL)
  )
);

CREATE INDEX prompt_changes_active_idx ON prompt_changes (prompt_id, activated_at DESC) WHERE status = 'active';
GRANT SELECT, INSERT ON prompt_changes TO app_rw;
GRANT UPDATE (status, regression_passed, approved_by, activated_at) ON prompt_changes TO app_rw;
