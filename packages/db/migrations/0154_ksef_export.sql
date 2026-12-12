-- H-01: harmonogram eksportu paczek KSeF 2.0. Uruchomienia (okno dat = znacznik HWM do pobierania przyrostowego)
-- i trwaly zapis zaimportowanych faktur. Idempotencja po numerze KSeF (PRIMARY KEY + ON CONFLICT DO NOTHING).
-- Tresc faktury (XML FA(3)) trzymana jako bytea, nie jako kolumna tekstowa; metadane KSeF w jsonb.

CREATE TABLE ksef_export_runs (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  status        text NOT NULL DEFAULT 'running' CHECK (status IN ('running', 'ok', 'failed')),
  window_from   timestamptz NOT NULL,
  window_to     timestamptz NOT NULL CHECK (window_to > window_from),
  subjects      jsonb NOT NULL DEFAULT '[]'::jsonb,
  exports       integer NOT NULL DEFAULT 0 CHECK (exports >= 0),
  fetched       integer NOT NULL DEFAULT 0 CHECK (fetched >= 0),
  imported      integer NOT NULL DEFAULT 0 CHECK (imported >= 0),
  duplicates    integer NOT NULL DEFAULT 0 CHECK (duplicates >= 0),
  error_code    text CHECK (error_code IS NULL OR error_code ~ '^[A-Z0-9_]{1,64}$'),
  started_at    timestamptz NOT NULL,
  finished_at   timestamptz,
  CHECK ((status = 'running') = (finished_at IS NULL))
);
CREATE INDEX ksef_export_runs_started_idx ON ksef_export_runs (started_at DESC);
-- Znacznik HWM = window_to ostatniego udanego uruchomienia.
CREATE INDEX ksef_export_runs_ok_idx ON ksef_export_runs (window_to DESC) WHERE status = 'ok';

CREATE TABLE ksef_export_invoices (
  ksef_number          text PRIMARY KEY CHECK (length(ksef_number) BETWEEN 5 AND 64),
  xml                  bytea NOT NULL,
  xml_sha256           text NOT NULL CHECK (xml_sha256 ~ '^[0-9a-f]{64}$'),
  metadata             jsonb NOT NULL DEFAULT '{}'::jsonb,
  permanent_storage_at timestamptz,
  run_id               uuid NOT NULL REFERENCES ksef_export_runs (id),
  imported_at          timestamptz NOT NULL
);
CREATE INDEX ksef_export_invoices_run_idx ON ksef_export_invoices (run_id);

GRANT SELECT, INSERT ON ksef_export_runs TO app_rw;
-- Po starcie zmienia sie tylko wynik uruchomienia.
GRANT UPDATE (status, exports, fetched, imported, duplicates, error_code, finished_at) ON ksef_export_runs TO app_rw;
-- Zaimportowane faktury sa niezmienne (bez UPDATE/DELETE).
GRANT SELECT, INSERT ON ksef_export_invoices TO app_rw;
