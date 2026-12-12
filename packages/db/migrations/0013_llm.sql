-- M1-T01: rejestr wywołań LLM i lista dostawców z umowami powierzenia (DPA).

CREATE TABLE llm_calls (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  agent_id    uuid REFERENCES people (id),
  model       text NOT NULL,
  provider    text NOT NULL CHECK (provider IN ('codix', 'gemini', 'ollama')),
  tokens_in   integer NOT NULL DEFAULT 0 CHECK (tokens_in >= 0),
  tokens_out  integer NOT NULL DEFAULT 0 CHECK (tokens_out >= 0),
  cost_minor  bigint NOT NULL DEFAULT 0 CHECK (cost_minor >= 0),
  currency    char(3) NOT NULL DEFAULT 'PLN',
  latency_ms  integer NOT NULL DEFAULT 0 CHECK (latency_ms >= 0),
  taint       text NOT NULL CHECK (taint IN ('trusted', 'internal', 'untrusted')),
  status      text NOT NULL CHECK (status IN ('ok', 'fallback', 'error', 'blocked_gate', 'budget_exceeded')),
  created_at  timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX llm_calls_agent_created_idx ON llm_calls (agent_id, created_at);

-- Lista dostawców z umowami powierzenia: [{provider, dpa_signed_at, scope}].
-- Pusta lista = do czasu podpisania umów dozwolony tylko dostawca lokalny (Ollama).
INSERT INTO instance_settings (key, value) VALUES ('llm_processors', '[]'::jsonb)
ON CONFLICT (key) DO NOTHING;
