-- M6-T04: serwer MCP dla klientow zewnetrznych. ACL narzedzi per klient (deny by default), limity per klient,
-- przypiete hashe opisow narzedzi udostepnianych na zewnatrz. Tylko narzedzia readOnly na start.

CREATE TABLE mcp_clients (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name             text NOT NULL CHECK (name ~ '^[a-z][a-z0-9_-]{1,63}$'),
  cert_fingerprint text NOT NULL CHECK (cert_fingerprint ~ '^[0-9a-f]{64}$'),
  status           text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'suspended', 'revoked')),
  rate_limit_per_min integer NOT NULL DEFAULT 60 CHECK (rate_limit_per_min BETWEEN 1 AND 6000),
  created_at       timestamptz NOT NULL DEFAULT now(),
  UNIQUE (name),
  UNIQUE (cert_fingerprint)
);

CREATE TABLE mcp_client_tools (
  client_id uuid NOT NULL REFERENCES mcp_clients (id),
  tool_name text NOT NULL CHECK (tool_name ~ '^[a-z][a-z0-9_]{1,63}$'),
  allowed   boolean NOT NULL DEFAULT false,
  PRIMARY KEY (client_id, tool_name)
);

-- Publikacja narzedzia na zewnatrz: hash opisu przypiety w momencie zatwierdzenia przez admina.
CREATE TABLE mcp_published_tools (
  tool_name       text PRIMARY KEY CHECK (tool_name ~ '^[a-z][a-z0-9_]{1,63}$'),
  definition_hash text NOT NULL CHECK (definition_hash ~ '^[0-9a-f]{64}$'),
  read_only       boolean NOT NULL DEFAULT true CHECK (read_only),
  published_at    timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE mcp_call_audit (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  client_id  uuid NOT NULL REFERENCES mcp_clients (id),
  tool_name  text NOT NULL CHECK (tool_name ~ '^[a-z][a-z0-9_]{1,63}$'),
  outcome    text NOT NULL CHECK (outcome IN ('ok', 'denied', 'rate_limited', 'error')),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX mcp_call_audit_client_idx ON mcp_call_audit (client_id, created_at DESC);

GRANT SELECT ON mcp_clients, mcp_client_tools, mcp_published_tools TO app_rw;
GRANT SELECT, INSERT ON mcp_call_audit TO app_rw;
