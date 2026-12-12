-- M3-T05: wynik trzystronnego dopasowania faktura / zamowienie / dokument przyjecia.
-- Wynik liczony deterministycznie (bez LLM). Wiersz jest niezmienny poza meta (tam trafia wyjasnienie
-- rozbieznosci od LLM, bez wplywu na result). Ponowne dopasowanie dopisuje nowy wiersz.

CREATE TABLE matches (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  invoice_id         uuid NOT NULL REFERENCES invoices (id),
  purchase_order_id  uuid REFERENCES purchase_orders (id),
  result             text NOT NULL CHECK (result IN ('ok', 'mismatch', 'missing_doc')),
  -- lista {field, sku?, expected, actual}; wartosci to liczby (grosze, ilosci) lub kody, bez danych osobowych
  mismatch_fields    jsonb NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(mismatch_fields) = 'array'),
  -- brakujace dokumenty: 'po', 'goods_receipt'
  missing_docs       jsonb NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(missing_docs) = 'array'),
  category           text NOT NULL CHECK (category ~ '^[a-z0-9_-]{1,64}$'),
  tolerance_version  text NOT NULL CHECK (length(tolerance_version) BETWEEN 1 AND 64),
  meta               jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(meta) = 'object'),
  created_at         timestamptz NOT NULL DEFAULT now(),
  CHECK ((result = 'missing_doc') = (jsonb_array_length(missing_docs) > 0)),
  CHECK (result <> 'ok' OR jsonb_array_length(mismatch_fields) = 0),
  CHECK (result <> 'mismatch' OR jsonb_array_length(mismatch_fields) > 0)
);
CREATE INDEX matches_invoice_idx ON matches (invoice_id, created_at DESC);

GRANT SELECT, INSERT ON matches TO app_rw;
GRANT UPDATE (meta) ON matches TO app_rw;
