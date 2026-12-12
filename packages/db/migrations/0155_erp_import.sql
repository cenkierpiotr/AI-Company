-- I-03: harmonogram importu z ERP (PO i dokumenty przyjecia PZ przez rejestr adapterow). Uruchomienia (okno `since` = HWM)
-- i trwaly zapis zaimportowanych dokumentow. Idempotencja po kluczu provider:kind:externalId (PRIMARY KEY + ON CONFLICT DO NOTHING).
-- Tresc dokumentu to kanoniczny rekord w jsonb (NIP dostawcy tylko jako hash SHA-256), bez kolumn tekstowych z danymi osobowymi.

CREATE TABLE erp_import_runs (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  status        text NOT NULL DEFAULT 'running' CHECK (status IN ('running', 'ok', 'partial', 'failed')),
  provider      text NOT NULL CHECK (provider IN ('fake', 'fakturownia', 'wfirma', 'infakt', 'ifirma')),
  since         timestamptz NOT NULL,
  fetched       integer NOT NULL DEFAULT 0 CHECK (fetched >= 0),
  imported      integer NOT NULL DEFAULT 0 CHECK (imported >= 0),
  duplicates    integer NOT NULL DEFAULT 0 CHECK (duplicates >= 0),
  failures      integer NOT NULL DEFAULT 0 CHECK (failures >= 0),
  retries       integer NOT NULL DEFAULT 0 CHECK (retries >= 0),
  error_code    text CHECK (error_code IS NULL OR error_code ~ '^[A-Z0-9_]{1,64}$'),
  started_at    timestamptz NOT NULL,
  finished_at   timestamptz,
  CHECK ((status = 'running') = (finished_at IS NULL))
);
CREATE INDEX erp_import_runs_started_idx ON erp_import_runs (started_at DESC);
-- Znacznik HWM = started_at ostatniego udanego (ok) uruchomienia danego dostawcy.
CREATE INDEX erp_import_runs_ok_idx ON erp_import_runs (provider, started_at DESC) WHERE status = 'ok';

CREATE TABLE erp_import_documents (
  external_key text PRIMARY KEY CHECK (external_key ~ '^[a-z]{3,16}:(purchase_order|goods_receipt):[^\s@]{1,64}$'),
  provider     text NOT NULL CHECK (provider IN ('fake', 'fakturownia', 'wfirma', 'infakt', 'ifirma')),
  kind         text NOT NULL CHECK (kind IN ('purchase_order', 'goods_receipt')),
  payload      jsonb NOT NULL,
  run_id       uuid NOT NULL REFERENCES erp_import_runs (id),
  imported_at  timestamptz NOT NULL
);
CREATE INDEX erp_import_documents_run_idx ON erp_import_documents (run_id);

GRANT SELECT, INSERT ON erp_import_runs TO app_rw;
-- Po starcie zmienia sie tylko wynik uruchomienia.
GRANT UPDATE (status, fetched, imported, duplicates, failures, retries, error_code, finished_at) ON erp_import_runs TO app_rw;
-- Zaimportowane dokumenty sa niezmienne (bez UPDATE/DELETE).
GRANT SELECT, INSERT ON erp_import_documents TO app_rw;
