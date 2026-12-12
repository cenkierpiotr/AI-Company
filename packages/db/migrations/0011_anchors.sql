-- 0011_anchors: kotwice głowy łańcucha audytu poza Postgresem (M1-T12, ADR-0009)
-- Tylko hash głowy i numer seq, bez danych osobowych. Kolejka egressu (OTS) to wiersze status = 'pending'.
CREATE TABLE audit_anchors (
  id              bigserial PRIMARY KEY,
  chain_head_hash text NOT NULL CHECK (chain_head_hash ~ '^[0-9a-f]{64}$'),
  seq             bigint NOT NULL CHECK (seq > 0),
  anchored_at     timestamptz(3) NOT NULL,
  store           text NOT NULL CHECK (store IN ('worm', 'ots')),
  proof           bytea,
  status          text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'confirmed')),
  UNIQUE (store, seq)
);
CREATE INDEX audit_anchors_pending_idx ON audit_anchors (id) WHERE status = 'pending';

-- Kotwica jest dowodem: bez DELETE/TRUNCATE; UPDATE wyłącznie pending -> confirmed z dołączeniem proof.
CREATE FUNCTION audit_anchors_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP IN ('DELETE', 'TRUNCATE') THEN
    RAISE EXCEPTION 'audit_anchors jest append-only: % jest niedozwolone', TG_OP
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF OLD.status <> 'pending' OR NEW.status <> 'confirmed'
     OR NEW.id <> OLD.id OR NEW.chain_head_hash <> OLD.chain_head_hash OR NEW.seq <> OLD.seq
     OR NEW.anchored_at <> OLD.anchored_at OR NEW.store <> OLD.store THEN
    RAISE EXCEPTION 'audit_anchors: dozwolone wyłącznie pending -> confirmed z proof'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN NEW;
END
$$;
CREATE TRIGGER audit_anchors_guard_row
  BEFORE UPDATE OR DELETE ON audit_anchors
  FOR EACH ROW EXECUTE FUNCTION audit_anchors_guard();
CREATE TRIGGER audit_anchors_guard_truncate
  BEFORE TRUNCATE ON audit_anchors
  FOR EACH STATEMENT EXECUTE FUNCTION audit_anchors_guard();

REVOKE ALL ON audit_anchors FROM app_rw, audit_writer;
GRANT SELECT, INSERT, UPDATE ON audit_anchors TO app_rw, audit_writer;
GRANT USAGE ON SEQUENCE audit_anchors_id_seq TO app_rw, audit_writer;
