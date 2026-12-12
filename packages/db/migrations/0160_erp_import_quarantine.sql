-- ADR-0022 opcja A (W46): zly rekord ERP nie blokuje HWM, trafia do kwarantanny. Bieg konczy sie `ok`, a licznik
-- `quarantined` pokazuje ile rekordow odlozono. Reczne zwolnienie (ponowna proba) lub odrzucenie robi operator (admin).
-- Tabela nie przechowuje tresci rekordu ani komunikatu bledu (tylko klucz zewnetrzny i kod przyczyny), wiec bez danych osobowych.
-- Konwencja repo: bez RLS (uprawnienia kolumnowe dla app_rw jak w erp_import_runs/documents).

ALTER TABLE erp_import_runs ADD COLUMN quarantined integer NOT NULL DEFAULT 0 CHECK (quarantined >= 0);
GRANT UPDATE (quarantined) ON erp_import_runs TO app_rw;

CREATE TABLE erp_import_quarantine (
  external_key  text PRIMARY KEY CHECK (external_key ~ '^[a-z]{3,16}:(purchase_order|goods_receipt):.{1,200}$'),
  provider      text NOT NULL CHECK (provider IN ('fake', 'fakturownia', 'wfirma', 'infakt', 'ifirma')),
  kind          text NOT NULL CHECK (kind IN ('purchase_order', 'goods_receipt')),
  -- quarantined: czeka na decyzje; released: operator zatwierdzil ponowna probe; rejected: odrzucony; resolved: zaimportowany po poprawce lub ponowieniu.
  status        text NOT NULL DEFAULT 'quarantined' CHECK (status IN ('quarantined', 'released', 'rejected', 'resolved')),
  reason_code   text NOT NULL CHECK (reason_code ~ '^[A-Z0-9_]{1,64}$'),
  attempts      integer NOT NULL DEFAULT 1 CHECK (attempts >= 1),
  run_id        uuid NOT NULL REFERENCES erp_import_runs (id),
  -- Okno `since` biegu, w ktorym rekord padl: ponowna proba cofa okno nastepnego biegu najdalej do tej wartosci.
  run_since     timestamptz NOT NULL,
  first_seen_at timestamptz NOT NULL,
  last_seen_at  timestamptz NOT NULL,
  decided_by    uuid,
  decided_at    timestamptz,
  CHECK ((decided_by IS NULL) = (decided_at IS NULL))
);
CREATE INDEX erp_import_quarantine_status_idx ON erp_import_quarantine (status, last_seen_at DESC);
CREATE INDEX erp_import_quarantine_released_idx ON erp_import_quarantine (provider, run_since) WHERE status = 'released';

GRANT SELECT, INSERT ON erp_import_quarantine TO app_rw;
GRANT UPDATE (status, reason_code, attempts, run_id, run_since, last_seen_at, decided_by, decided_at) ON erp_import_quarantine TO app_rw;
