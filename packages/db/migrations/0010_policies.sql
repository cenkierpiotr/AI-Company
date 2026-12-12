-- M1-T05: polityki autonomii L1-L4 (ADR-0007). Reguły jako dane; effective = min(manifest, instancja, agent).
-- Domyślnie L1: brak wiersza oznacza L1. Podniesienie effective_autonomy tylko ręcznie przez admina.
CREATE TABLE policies (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  scope              text NOT NULL CHECK (scope IN ('instance', 'agent')),
  target_id          uuid,
  max_autonomy       smallint NOT NULL DEFAULT 1 CHECK (max_autonomy BETWEEN 1 AND 4),
  effective_autonomy smallint NOT NULL DEFAULT 1 CHECK (effective_autonomy BETWEEN 1 AND 4),
  set_by             uuid REFERENCES user_accounts(id),
  set_at             timestamptz NOT NULL DEFAULT now(),
  reason             text NOT NULL,
  change_source      text NOT NULL DEFAULT 'admin' CHECK (change_source IN ('admin', 'degrade')),
  CONSTRAINT policies_scope_target CHECK (
    (scope = 'instance' AND target_id IS NULL) OR (scope = 'agent' AND target_id IS NOT NULL)
  ),
  CONSTRAINT policies_effective_le_max CHECK (effective_autonomy <= max_autonomy),
  -- Degradacja systemowa nie ma człowieka; zmiana ręczna musi wskazywać admina.
  CONSTRAINT policies_set_by_for_admin CHECK (change_source = 'degrade' OR set_by IS NOT NULL)
);

CREATE UNIQUE INDEX policies_scope_target_uq ON policies (scope, COALESCE(target_id::text, ''));
