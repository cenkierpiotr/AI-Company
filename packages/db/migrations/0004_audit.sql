-- 0004_audit: łańcuch audytu bez PII (M0-T09, review K1)
-- Wyłącznie metadane: actor (UUID), action, meta (allowlista kluczy egzekwowana w aplikacji),
-- pii_ref (UUID wiersza pii_vault) i payload_hash (HMAC-SHA256). Tabela shred_log należy do 0003.

CREATE TABLE audit_log (
  seq          bigint PRIMARY KEY CHECK (seq > 0),
  prev_hash    text NOT NULL CHECK (prev_hash ~ '^[0-9a-f]{64}$'),
  entry_hash   text NOT NULL UNIQUE CHECK (entry_hash ~ '^[0-9a-f]{64}$'),
  actor        uuid NOT NULL,
  actor_kind   text NOT NULL CHECK (actor_kind IN ('human', 'agent', 'system')),
  action       text NOT NULL,
  meta         jsonb NOT NULL DEFAULT '{}'::jsonb,
  pii_ref      uuid,
  payload_hash text NOT NULL CHECK (payload_hash ~ '^[0-9a-f]{64}$'),
  ts           timestamptz(3) NOT NULL
);
CREATE INDEX audit_log_action_idx ON audit_log (action);
CREATE INDEX audit_log_actor_idx ON audit_log (actor);

-- Głowa łańcucha: jeden wiersz, blokowany SELECT ... FOR UPDATE przy dopisywaniu.
CREATE TABLE audit_head (
  id        smallint PRIMARY KEY CHECK (id = 1),
  last_hash text NOT NULL CHECK (last_hash ~ '^[0-9a-f]{64}$'),
  seq       bigint NOT NULL CHECK (seq >= 0)
);
INSERT INTO audit_head (id, last_hash, seq) VALUES (1, repeat('0', 64), 0);

CREATE FUNCTION audit_log_forbid_mutation() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'audit_log jest append-only: % jest niedozwolone', TG_OP
    USING ERRCODE = 'insufficient_privilege';
END
$$;

CREATE TRIGGER audit_log_no_update_delete
  BEFORE UPDATE OR DELETE ON audit_log
  FOR EACH ROW EXECUTE FUNCTION audit_log_forbid_mutation();
CREATE TRIGGER audit_log_no_truncate
  BEFORE TRUNCATE ON audit_log
  FOR EACH STATEMENT EXECUTE FUNCTION audit_log_forbid_mutation();

-- Głowa może tylko rosnąć o 1 i nigdy nie jest usuwana.
CREATE FUNCTION audit_head_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'audit_head: DELETE jest niedozwolone' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF NEW.seq <> OLD.seq + 1 THEN
    RAISE EXCEPTION 'audit_head: seq musi rosnąć o 1 (było %, jest %)', OLD.seq, NEW.seq
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END
$$;
CREATE TRIGGER audit_head_guard_trg
  BEFORE UPDATE OR DELETE ON audit_head
  FOR EACH ROW EXECUTE FUNCTION audit_head_guard();

-- Uprawnienia: domyślne uprawnienia app_rw (0000) są odbierane i nadawane od nowa.
REVOKE ALL ON audit_log, audit_head FROM app_rw, audit_writer;
REVOKE UPDATE, DELETE, TRUNCATE ON audit_log FROM PUBLIC;
GRANT SELECT, INSERT ON audit_log TO app_rw, audit_writer;
GRANT SELECT, UPDATE ON audit_head TO app_rw, audit_writer;
