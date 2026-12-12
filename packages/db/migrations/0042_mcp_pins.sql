-- M3-T10: przypiete hashe definicji narzedzi zewnetrznych serwerow MCP (ochrona przed "rug pull").
-- status: pinned = uzywalne; blocked = definicja zmieniona po przypieciu, czeka na decyzje admina (pending_hash).
-- Tylko hashe i nazwy techniczne, bez tresci opisow i bez PII.
CREATE TABLE mcp_pins (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  server_id       text NOT NULL,
  tool_name       text NOT NULL,
  definition_hash text NOT NULL,
  pending_hash    text,
  status          text NOT NULL DEFAULT 'pinned' CHECK (status IN ('pinned', 'blocked')),
  pinned_at       timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now(),
  UNIQUE (server_id, tool_name)
);

GRANT SELECT, INSERT, UPDATE ON mcp_pins TO app_rw;
