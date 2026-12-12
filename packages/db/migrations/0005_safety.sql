-- 0005_safety: kill-switch i liczniki breakerów w Postgresie, bez Redis (M0-T14)

CREATE TABLE kill_switches (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  scope       text NOT NULL CHECK (scope IN ('global', 'agent', 'connector')),
  target_id   text,
  engaged_by  text NOT NULL,
  engaged_at  timestamptz NOT NULL DEFAULT now(),
  reason      text NOT NULL,
  released_by text,
  released_at timestamptz,
  CHECK ((scope = 'global' AND target_id IS NULL) OR (scope <> 'global' AND target_id IS NOT NULL)),
  CHECK ((released_at IS NULL) = (released_by IS NULL))
);

-- Co najwyżej jeden aktywny kill-switch na (scope, target).
CREATE UNIQUE INDEX kill_switches_active_uniq
  ON kill_switches (scope, COALESCE(target_id, ''))
  WHERE released_at IS NULL;

CREATE TABLE rate_counters (
  key          text PRIMARY KEY,
  window_start timestamptz NOT NULL,
  count        integer NOT NULL CHECK (count >= 0)
);
