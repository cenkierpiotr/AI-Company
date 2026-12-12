-- M3-T09: katalog nazwanych zapytan domenowych (query_domain). Agent nie dostaje surowego SQL,
-- tylko nazwe zapytania z walidowanymi schematami wejscia i wyjscia. Katalog jest tylko do odczytu
-- dla aplikacji (zmiana wylacznie migracja), a kod ma identyczny rejestr (test sprawdza zgodnosc).

CREATE TABLE domain_queries (
  name               text PRIMARY KEY CHECK (name ~ '^[a-z][a-z0-9_]{1,63}$'),
  -- opis schematow jako jsonb (JSON Schema wygenerowany z Zod), bez danych osobowych
  schema_in          jsonb NOT NULL CHECK (jsonb_typeof(schema_in) = 'object'),
  schema_out         jsonb NOT NULL CHECK (jsonb_typeof(schema_out) = 'object'),
  read_only          boolean NOT NULL DEFAULT true CHECK (read_only),
  idempotent         boolean NOT NULL DEFAULT true CHECK (idempotent),
  requires_approval  boolean NOT NULL DEFAULT false CHECK (NOT requires_approval),
  compensated_by     text CHECK (compensated_by IS NULL OR compensated_by ~ '^[a-z][a-z0-9_]{1,63}$'),
  created_at         timestamptz NOT NULL DEFAULT now()
);

GRANT SELECT ON domain_queries TO app_rw;

INSERT INTO domain_queries (name, schema_in, schema_out) VALUES
  ('get_invoice', '{"type":"object"}'::jsonb, '{"type":"object"}'::jsonb),
  ('list_open_invoices', '{"type":"object"}'::jsonb, '{"type":"object"}'::jsonb),
  ('get_match', '{"type":"object"}'::jsonb, '{"type":"object"}'::jsonb),
  ('get_vendor_check', '{"type":"object"}'::jsonb, '{"type":"object"}'::jsonb),
  ('get_payment_draft', '{"type":"object"}'::jsonb, '{"type":"object"}'::jsonb);
