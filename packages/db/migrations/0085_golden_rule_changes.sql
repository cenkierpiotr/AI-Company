-- OIC-T12: przeplyw zmiany zlotej reguly przez czlowieka (ADR-0013).
-- golden_rule_changes: propozycje zmian (agent lub czlowiek) i decyzje approver/compliance.
-- golden_rule_versions: efektywne wersje regul po zatwierdzeniu (pelna regula jako jsonb, historia wewnatrz reguly).
-- Zatwierdzenie nigdy nie pochodzi z propozycji: kolumny decyzji ustawia wylacznie sciezka decyzji czlowieka.

CREATE TABLE golden_rule_changes (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  rule_id         text NOT NULL CHECK (rule_id ~ '^GR-[A-Z]{3}-[0-9]{3}$'),
  base_version    integer NOT NULL CHECK (base_version >= 1),
  proposed_by     text NOT NULL CHECK (proposed_by ~ '^(agent|human):[A-Za-z0-9_.:-]{1,128}$'),
  patch           jsonb NOT NULL CHECK (jsonb_typeof(patch) = 'object' AND patch <> '{}'::jsonb),
  reason          text NOT NULL CHECK (length(reason) BETWEEN 10 AND 500),
  status          text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected')),
  idempotency_key text CHECK (idempotency_key IS NULL OR length(idempotency_key) BETWEEN 8 AND 128),
  created_at      timestamptz NOT NULL DEFAULT now(),
  decided_by      text CHECK (decided_by IS NULL OR decided_by ~ '^human:[A-Za-z0-9_.:-]{1,128}$'),
  decided_at      timestamptz,
  decision_note   text CHECK (decision_note IS NULL OR length(decision_note) <= 500),
  new_version     integer CHECK (new_version IS NULL OR new_version >= 2),
  CHECK ((status = 'pending') = (decided_by IS NULL AND decided_at IS NULL)),
  CHECK ((status = 'approved') = (new_version IS NOT NULL)),
  CHECK (decided_by IS NULL OR decided_by <> proposed_by)
);

CREATE UNIQUE INDEX golden_rule_changes_idem_uq ON golden_rule_changes (proposed_by, idempotency_key) WHERE idempotency_key IS NOT NULL;
CREATE UNIQUE INDEX golden_rule_changes_new_version_uq ON golden_rule_changes (rule_id, new_version) WHERE new_version IS NOT NULL;
CREATE INDEX golden_rule_changes_pending_idx ON golden_rule_changes (created_at) WHERE status = 'pending';

CREATE TABLE golden_rule_versions (
  rule_id        text NOT NULL CHECK (rule_id ~ '^GR-[A-Z]{3}-[0-9]{3}$'),
  version        integer NOT NULL CHECK (version >= 2),
  rule           jsonb NOT NULL CHECK (jsonb_typeof(rule) = 'object'),
  approved_by    text NOT NULL CHECK (approved_by ~ '^human:[A-Za-z0-9_.:-]{1,128}$'),
  review_due_at  date NOT NULL,
  created_at     timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (rule_id, version)
);

GRANT SELECT, INSERT ON golden_rule_changes TO app_rw;
-- Jedyna zmiana wiersza propozycji: decyzja czlowieka. Tresc propozycji (patch, reason, autor) jest niezmienna.
GRANT UPDATE (status, decided_by, decided_at, decision_note, new_version) ON golden_rule_changes TO app_rw;
-- Wersje sa append-only (brak UPDATE i DELETE).
GRANT SELECT, INSERT ON golden_rule_versions TO app_rw;
