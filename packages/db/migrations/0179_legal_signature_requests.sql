-- W47 Task 5: wnioski o podpis (intent.contract.sign). Podpis zawsze czlowiek (ADR-0014); tabela nie zawiera podpisu, tylko decyzje.
CREATE TABLE legal_signature_requests (
  id           uuid PRIMARY KEY,
  contract_id  uuid NOT NULL REFERENCES legal_contracts (id),
  requested_by text NOT NULL CHECK (requested_by ~ '^[A-Za-z0-9_:-]{1,64}$'),
  status       text NOT NULL DEFAULT 'requested' CHECK (status IN ('requested', 'signed', 'rejected')),
  decided_by   text CHECK (decided_by ~ '^[A-Za-z0-9_:-]{1,64}$'),
  created_at   timestamptz NOT NULL,
  decided_at   timestamptz,
  CHECK ((decided_by IS NULL) = (decided_at IS NULL))
);
CREATE UNIQUE INDEX legal_signature_requests_active_idx ON legal_signature_requests (contract_id) WHERE status = 'requested';

GRANT SELECT, INSERT ON legal_signature_requests TO app_rw;
GRANT UPDATE (status, decided_by, decided_at) ON legal_signature_requests TO app_rw;
