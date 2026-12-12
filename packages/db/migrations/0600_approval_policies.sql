-- Polityki akceptacji (ADR-0025): tryby auto / auto_notify / require_approval ustawiane przez czlowieka (admin).
-- Tylko do przodu. Zapisy wylacznie przez modul administracyjny (test statyczny), agent nie ma sciezki zapisu.
CREATE TABLE approval_policies (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  scope             text NOT NULL CHECK (scope IN ('instance', 'category', 'agent', 'agent_category')),
  category          text CHECK (category IN ('email_internal','email_external','payment','tax_filing','publication','contract_legal','hr_hiring','data_deletion','task_ops','kb_housekeeping')),
  agent_id          uuid REFERENCES agents (id),
  department        text CHECK (department ~ '^[a-z][a-z0-9_]{0,62}$'),
  amount_from_minor bigint CHECK (amount_from_minor >= 0),
  condition         jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(condition) = 'object'),
  mode              text NOT NULL CHECK (mode IN ('auto', 'auto_notify', 'require_approval')),
  notify_channel    text CHECK (notify_channel ~ '^[a-z][a-z0-9_]{0,31}$'),
  undo_window_sec   integer NOT NULL DEFAULT 0 CHECK (undo_window_sec BETWEEN 0 AND 86400),
  version           integer NOT NULL DEFAULT 1 CHECK (version >= 1),
  set_by            text,
  reason            text NOT NULL,
  set_at            timestamptz NOT NULL DEFAULT now(),
  enabled           boolean NOT NULL DEFAULT true,
  -- Spojnosc zakresu z polami (jak schemat zod).
  CONSTRAINT approval_policies_scope_shape CHECK (
    ((scope IN ('category', 'agent_category')) = (category IS NOT NULL))
    AND ((scope IN ('agent', 'agent_category')) = (agent_id IS NOT NULL))
  ),
  -- data_deletion jest twarda podloga: polityka nie moze go poluzowac (duplikat reguly z kodu).
  CONSTRAINT approval_policies_deletion_floor CHECK (category IS DISTINCT FROM 'data_deletion' OR mode = 'require_approval'),
  CONSTRAINT approval_policies_notify_mode CHECK (notify_channel IS NULL OR mode = 'auto_notify')
);
CREATE UNIQUE INDEX approval_policies_key_idx ON approval_policies (
  scope, COALESCE(category, ''), COALESCE(agent_id::text, ''), COALESCE(department, ''), COALESCE(amount_from_minor, -1), (condition::text)
);

-- Kazda wersja polityki (kopia): historia zmian i przywracanie. Bez UPDATE/DELETE.
CREATE TABLE approval_policy_history (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  policy_id   uuid NOT NULL REFERENCES approval_policies (id),
  version     integer NOT NULL,
  change_kind text NOT NULL CHECK (change_kind IN ('create', 'update', 'disable', 'restore', 'preset', 'degrade', 'migration')),
  snapshot    jsonb NOT NULL,
  changed_by  text,
  reason      text NOT NULL,
  changed_at  timestamptz NOT NULL DEFAULT now(),
  UNIQUE (policy_id, version)
);

-- Definicje presetow jako dane (zrodlem prawdy w kodzie jest APPROVAL_PRESETS; test pilnuje zgodnosci).
CREATE TABLE approval_presets (
  id         text PRIMARY KEY,
  label_pl   text NOT NULL,
  definition jsonb NOT NULL
);
INSERT INTO approval_presets (id, label_pl, definition) VALUES
  ('full_freedom', 'Pełna swoboda', '{"modes": {"email_internal": "auto", "email_external": "auto", "payment": "require_approval", "tax_filing": "require_approval", "publication": "auto", "contract_legal": "auto", "hr_hiring": "auto", "data_deletion": "require_approval", "task_ops": "auto", "kb_housekeeping": "auto"}, "safeguards": {"four_eyes_payments": false, "webauthn_remote_approvals": false, "critical_friction": false, "second_admin_for_loosening": false}}'::jsonb),
  ('balanced', 'Zrównoważony', '{"modes": {"email_internal": "auto", "email_external": "require_approval", "payment": "require_approval", "tax_filing": "require_approval", "publication": "auto_notify", "contract_legal": "require_approval", "hr_hiring": "require_approval", "data_deletion": "require_approval", "task_ops": "auto", "kb_housekeeping": "auto"}, "safeguards": {"four_eyes_payments": true, "webauthn_remote_approvals": false, "critical_friction": true, "second_admin_for_loosening": false}}'::jsonb),
  ('cautious', 'Ostrożny', '{"modes": {"email_internal": "require_approval", "email_external": "require_approval", "payment": "require_approval", "tax_filing": "require_approval", "publication": "require_approval", "contract_legal": "require_approval", "hr_hiring": "require_approval", "data_deletion": "require_approval", "task_ops": "require_approval", "kb_housekeeping": "require_approval"}, "safeguards": {"four_eyes_payments": true, "webauthn_remote_approvals": true, "critical_friction": true, "second_admin_for_loosening": true}}'::jsonb);

-- Limity akcji automatycznych (godzinowe, dobowe, kwotowe, odbiorcy). Przekroczenie => require_approval do konca okna.
CREATE TABLE approval_limits (
  id                         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  agent_id                   uuid REFERENCES agents (id),
  category                   text CHECK (category IN ('email_internal','email_external','payment','tax_filing','publication','contract_legal','hr_hiring','data_deletion','task_ops','kb_housekeeping')),
  max_per_hour               integer CHECK (max_per_hour > 0),
  max_per_day                integer CHECK (max_per_day > 0),
  max_amount_per_day_minor   bigint CHECK (max_amount_per_day_minor > 0),
  max_recipients_per_action  integer CHECK (max_recipients_per_action > 0),
  set_by                     text,
  set_at                     timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX approval_limits_key_idx ON approval_limits (COALESCE(agent_id::text, ''), COALESCE(category, ''));

-- Swiadoma zgoda wlasciciela na luzowanie kategorii wysokiego ryzyka (platnosci, podatki). Zgoda jest wiazaca dopoki nie cofnieta.
CREATE TABLE approval_consents (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  category     text NOT NULL CHECK (category IN ('payment', 'tax_filing', 'contract_legal')),
  text_version text NOT NULL,
  granted_by   text NOT NULL,
  second_admin text,
  reason       text NOT NULL,
  granted_at   timestamptz NOT NULL DEFAULT now(),
  revoked_by   text,
  revoked_at   timestamptz,
  CHECK ((revoked_by IS NULL) = (revoked_at IS NULL))
);
CREATE INDEX approval_consents_cat_idx ON approval_consents (category, granted_at);

-- Dziennik "wykonane automatem": akcje w trybach auto i auto_notify (bez tresci intencji).
CREATE TABLE approval_auto_actions (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  intent_id      uuid NOT NULL REFERENCES intents (id),
  agent_id       uuid NOT NULL REFERENCES agents (id),
  category       text NOT NULL,
  mode           text NOT NULL CHECK (mode IN ('auto', 'auto_notify')),
  policy_id      uuid REFERENCES approval_policies (id),
  policy_version integer,
  rule           text NOT NULL,
  correlation_id uuid NOT NULL,
  amount_minor   bigint,
  recipients     integer NOT NULL DEFAULT 1,
  status         text NOT NULL DEFAULT 'executed' CHECK (status IN ('executed', 'cancelled', 'failed')),
  notified_at    timestamptz,
  undo_deadline  timestamptz,
  created_at     timestamptz NOT NULL DEFAULT now(),
  UNIQUE (intent_id)
);
CREATE INDEX approval_auto_actions_window_idx ON approval_auto_actions (agent_id, category, created_at);

GRANT SELECT, INSERT ON approval_policies, approval_policy_history, approval_presets, approval_limits, approval_consents, approval_auto_actions TO app_rw;
GRANT UPDATE (amount_from_minor, condition, mode, notify_channel, undo_window_sec, version, set_by, reason, set_at, enabled) ON approval_policies TO app_rw;
GRANT UPDATE (max_per_hour, max_per_day, max_amount_per_day_minor, max_recipients_per_action, set_by, set_at) ON approval_limits TO app_rw;
GRANT UPDATE (revoked_by, revoked_at) ON approval_consents TO app_rw;
GRANT UPDATE (status, notified_at) ON approval_auto_actions TO app_rw;
