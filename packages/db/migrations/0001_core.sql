-- 0001_core: rdzeń procesów, outbox, idempotencja, timery (M0-T05)
-- Wszystkie tabele mają klucz id UUID z gen_random_uuid() (pgcrypto, 0000_init).

-- Ustawienia instancji: klucz-wartość z JSON.
CREATE TABLE instance_settings (
  key text PRIMARY KEY,
  value jsonb NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  -- Autonomia L2-L4 zakazana w M0 (odblokowanie to osobna migracja w M1+).
  CONSTRAINT instance_settings_autonomy_l1 CHECK (key <> 'default_autonomy' OR value = '1'::jsonb),
  CONSTRAINT instance_settings_embedding_dim_pos CHECK (
    key <> 'embedding_dim' OR (jsonb_typeof(value) = 'number' AND (value #>> '{}')::int > 0)
  )
);

INSERT INTO instance_settings (key, value) VALUES
  ('night_mode', '{"enabled": false, "start": "19:00", "end": "06:55", "tz": "Europe/Warsaw"}'::jsonb),
  ('embedding_dim', '1024'::jsonb),
  ('default_autonomy', '1'::jsonb),
  ('ai_sender_label', 'true'::jsonb);

-- Wymiar wektora z ustawienia (tabele z kolumną vector powstają dopiero w M5 i używają tej funkcji).
CREATE FUNCTION acos_embedding_dim() RETURNS int
LANGUAGE sql STABLE AS $$
  SELECT (value #>> '{}')::int FROM instance_settings WHERE key = 'embedding_dim'
$$;

-- Szablony procesów (wersjonowane).
CREATE TABLE process_definitions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL,
  version int NOT NULL CHECK (version > 0),
  dsl jsonb NOT NULL,
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (name, version)
);

CREATE TABLE process_instances (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  definition_id uuid NOT NULL REFERENCES process_definitions (id),
  status text NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'running', 'waiting', 'done', 'failed')),
  context jsonb NOT NULL DEFAULT '{}'::jsonb,
  correlation_id text NOT NULL,
  started_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX process_instances_status_idx ON process_instances (status);
CREATE INDEX process_instances_correlation_idx ON process_instances (correlation_id);

-- agent_id bez FK: tabela agents powstaje w 0002 (M0-T06), FK dodaje późniejsza migracja.
CREATE TABLE tasks (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  instance_id uuid NOT NULL REFERENCES process_instances (id),
  agent_id uuid,
  type text NOT NULL,
  payload jsonb NOT NULL DEFAULT '{}'::jsonb,
  state text NOT NULL DEFAULT 'queued' CHECK (state IN ('queued', 'running', 'done', 'failed')),
  taint text NOT NULL DEFAULT 'untrusted' CHECK (taint IN ('untrusted', 'internal', 'trusted')),
  available_at timestamptz NOT NULL DEFAULT now(),
  attempts int NOT NULL DEFAULT 0 CHECK (attempts >= 0)
);
CREATE INDEX tasks_queue_idx ON tasks (available_at) WHERE state = 'queued';
CREATE INDEX tasks_instance_idx ON tasks (instance_id);

-- Transactional outbox (at-least-once do NATS).
CREATE TABLE outbox (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  subject text NOT NULL,
  envelope jsonb NOT NULL,
  published_at timestamptz,
  attempts int NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX outbox_unpublished_idx ON outbox (created_at) WHERE published_at IS NULL;

-- Idempotencja; scope konsumentów w formacie 'consumer:<nazwa>'.
CREATE TABLE idempotency_keys (
  key text NOT NULL,
  scope text NOT NULL,
  result_ref text,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (scope, key)
);

-- Atomowe zajęcie klucza: przy powtórce zwraca istniejący wynik (created = false).
CREATE FUNCTION acos_idempotency_claim(p_scope text, p_key text, p_result_ref text)
RETURNS TABLE (result_ref text, created boolean)
LANGUAGE plpgsql AS $$
BEGIN
  INSERT INTO idempotency_keys (scope, key, result_ref)
  VALUES (p_scope, p_key, p_result_ref)
  ON CONFLICT (scope, key) DO NOTHING;
  IF FOUND THEN
    RETURN QUERY SELECT p_result_ref, true;
  ELSE
    RETURN QUERY SELECT i.result_ref, false FROM idempotency_keys i
      WHERE i.scope = p_scope AND i.key = p_key;
  END IF;
END
$$;

-- Timery: active (zegar roboczy, można pauzować) i statutory (ustawowe).
CREATE TABLE timers (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  kind text NOT NULL CHECK (kind IN ('active', 'statutory')),
  due_at timestamptz NOT NULL,
  paused_at timestamptz,
  tz text NOT NULL DEFAULT 'Europe/Warsaw',
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX timers_due_idx ON timers (due_at) WHERE paused_at IS NULL;

-- Uprawnienia: CRUD dla app_rw dają domyślne uprawnienia z 0000; jawnie dla pewności.
GRANT SELECT, INSERT, UPDATE, DELETE ON
  instance_settings, process_definitions, process_instances, tasks, outbox, idempotency_keys, timers
  TO app_rw;
GRANT EXECUTE ON FUNCTION acos_embedding_dim(), acos_idempotency_claim(text, text, text) TO app_rw;
