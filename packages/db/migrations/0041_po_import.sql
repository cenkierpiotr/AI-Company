-- M3-T04: dane do trzystronnego dopasowania (PO, dokumenty przyjecia) z importu plikow lub adaptera ERP.
-- Dane firm i dokumentow, bez PII osob. NIP dostawcy wylacznie jako SHA-256 hex. Kwoty w groszach (PLN).
-- Zamowienia i przyjecia sa niezmienne po zapisie (brak UPDATE): zmiana mapowania nie przepisuje starych rekordow.

CREATE TABLE import_batches (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  kind             text NOT NULL CHECK (kind IN ('purchase_orders', 'goods_receipts')),
  source           text NOT NULL CHECK (source IN ('file', 'erp')),
  mapping_name     text NOT NULL CHECK (mapping_name ~ '^[a-z0-9:.-]{1,64}$'),
  mapping_version  integer NOT NULL CHECK (mapping_version >= 1),
  source_sha256    text NOT NULL CHECK (source_sha256 ~ '^[0-9a-f]{64}$'),
  rows_total       integer NOT NULL CHECK (rows_total >= 0),
  rows_imported    integer NOT NULL CHECK (rows_imported >= 0),
  rows_failed      integer NOT NULL CHECK (rows_failed >= 0),
  rows_duplicate   integer NOT NULL DEFAULT 0 CHECK (rows_duplicate >= 0),
  -- lista bledow {row, field, code}; bez wartosci komorek (te moga zawierac dane osobowe)
  report           jsonb NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(report) = 'array'),
  created_at       timestamptz NOT NULL DEFAULT now(),
  CHECK (rows_imported + rows_failed + rows_duplicate <= rows_total)
);

CREATE TABLE purchase_orders (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  po_number         text NOT NULL UNIQUE CHECK (po_number ~ '^[^[:space:]@]{1,64}$'),
  supplier_nip_hash text CHECK (supplier_nip_hash ~ '^[0-9a-f]{64}$'),
  order_date        date NOT NULL,
  currency          text NOT NULL DEFAULT 'PLN' CHECK (currency = 'PLN'),
  mapping_version   integer NOT NULL CHECK (mapping_version >= 1),
  source_import_id  uuid NOT NULL REFERENCES import_batches (id),
  created_at        timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE po_lines (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  purchase_order_id uuid NOT NULL REFERENCES purchase_orders (id),
  line_no           integer NOT NULL CHECK (line_no >= 1),
  sku               text NOT NULL CHECK (length(sku) BETWEEN 1 AND 64),
  qty               numeric(18, 4) NOT NULL CHECK (qty >= 0),
  unit              text NOT NULL CHECK (length(unit) BETWEEN 1 AND 16),
  unit_price_minor  bigint NOT NULL CHECK (unit_price_minor >= 0),
  UNIQUE (purchase_order_id, line_no)
);

CREATE TABLE goods_receipts (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  gr_number         text NOT NULL UNIQUE CHECK (gr_number ~ '^[^[:space:]@]{1,64}$'),
  po_number         text NOT NULL CHECK (po_number ~ '^[^[:space:]@]{1,64}$'),
  receipt_date      date NOT NULL,
  -- w ERP dokument przyjecia zewnetrznego PZ (WZ to wydanie); model nazywa go goods_receipt
  erp_doc_type      text NOT NULL DEFAULT 'PZ' CHECK (erp_doc_type = 'PZ'),
  mapping_version   integer NOT NULL CHECK (mapping_version >= 1),
  source_import_id  uuid NOT NULL REFERENCES import_batches (id),
  created_at        timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX goods_receipts_po_number_idx ON goods_receipts (po_number);

CREATE TABLE gr_lines (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  goods_receipt_id  uuid NOT NULL REFERENCES goods_receipts (id),
  line_no           integer NOT NULL CHECK (line_no >= 1),
  sku               text NOT NULL CHECK (length(sku) BETWEEN 1 AND 64),
  qty               numeric(18, 4) NOT NULL CHECK (qty >= 0),
  unit              text NOT NULL CHECK (length(unit) BETWEEN 1 AND 16),
  UNIQUE (goods_receipt_id, line_no)
);

-- Tylko dopisywanie dokumentow; w partii wolno jedynie domknac liczniki (po wstawieniu dokumentow w tej samej transakcji).
GRANT SELECT, INSERT ON import_batches, purchase_orders, po_lines, goods_receipts, gr_lines TO app_rw;
GRANT UPDATE (rows_imported, rows_duplicate) ON import_batches TO app_rw;
