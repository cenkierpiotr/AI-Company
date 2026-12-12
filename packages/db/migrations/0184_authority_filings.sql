-- W47 Task 8: zgloszenia do urzedow (JPK_V7, ZUS DRA, e-Deklaracje). Wylacznie szkic + zatwierdzenie czlowieka.
-- Brak danych osobowych: tresc zgloszenia to agregaty z ksiag (payload_sha256 + liczba wierszy), sam payload zostaje w konektorze.
-- Idempotencja: jedno zgloszenie na (rodzaj, okres, skrot tresci).

CREATE TABLE authority_filings (
  id             uuid PRIMARY KEY,
  kind           text NOT NULL CHECK (kind IN ('jpk_v7', 'zus_dra', 'edeklaracja')),
  period         text NOT NULL CHECK (period ~ '^\d{4}-(0[1-9]|1[0-2])$'),
  draft_id       text NOT NULL CHECK (length(draft_id) BETWEEN 1 AND 80),
  payload_sha256 text NOT NULL CHECK (payload_sha256 ~ '^[0-9a-f]{64}$'),
  entry_count    integer NOT NULL CHECK (entry_count >= 0),
  status         text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'pending_approval', 'submitted', 'rejected')),
  intent_id      uuid,
  decided_by     uuid,
  receipt_ref    text CHECK (receipt_ref IS NULL OR length(receipt_ref) BETWEEN 1 AND 120),
  created_at     timestamptz NOT NULL,
  decided_at     timestamptz,
  CHECK ((decided_by IS NULL) = (decided_at IS NULL)),
  CHECK ((status = 'submitted') = (receipt_ref IS NOT NULL)),
  UNIQUE (kind, period, payload_sha256)
);

GRANT SELECT, INSERT ON authority_filings TO app_rw;
GRANT UPDATE (status, intent_id, decided_by, decided_at, receipt_ref) ON authority_filings TO app_rw;
