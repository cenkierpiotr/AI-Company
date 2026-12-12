-- P-03: atomowy claim klucza importu ERP (ochrona przed rownoleglymi instancjami: has() potem save() byl wyscigiem).
-- Pierwszy INSERT wygrywa (ON CONFLICT DO NOTHING / DO UPDATE tylko dla porzuconego claimu starszego niz TTL).
CREATE TABLE erp_import_claims (
  external_key text PRIMARY KEY CHECK (external_key ~ '^[a-z]{3,16}:(purchase_order|goods_receipt):[^\s@]{1,64}$'),
  claimed_at   timestamptz NOT NULL
);

GRANT SELECT, INSERT, DELETE ON erp_import_claims TO app_rw;
GRANT UPDATE (claimed_at) ON erp_import_claims TO app_rw;
