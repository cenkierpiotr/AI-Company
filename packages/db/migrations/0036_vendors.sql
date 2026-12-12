-- M2-T12 (luka): rejestr dostawcow dla anty-BEC (evaluateBec). Numer 0036 przydzielony zadaniu.
-- Dane firm (nie osob): nazwa, domeny, kanaly zwrotne firmy. IBAN-y wylacznie jako SHA-256 hex (bez jawnych numerow).

CREATE TABLE vendors (
  id                    uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name                  text NOT NULL CHECK (length(name) BETWEEN 1 AND 200),
  domains               text[] NOT NULL CHECK (cardinality(domains) >= 1),
  approved_iban_hashes  text[] NOT NULL DEFAULT '{}' CHECK (array_to_string(approved_iban_hashes, ',') !~ '[^0-9a-f,]'),
  callback_channels     text[] NOT NULL DEFAULT '{}',
  created_at            timestamptz NOT NULL DEFAULT now(),
  updated_at            timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX vendors_domains_idx ON vendors USING gin (domains);

GRANT SELECT, INSERT, UPDATE ON vendors TO app_rw;
