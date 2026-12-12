-- M3-T03: kontrahenci i wynik weryfikacji (Biala Lista VAT, VIES, GUS, MPP) z cache TTL (checked_at).
-- M3-T02 (model faktury) nie jest jeszcze na main, wiec tabela powstaje tutaj. Dane firm, bez PII osob.
-- NIP wylacznie jako SHA-256 hex. Wynik cache w jsonb: fingerprint (hash rachunku, data platnosci), powody (kody), bez numerow rachunkow.

-- Tabela counterparties (z kolumnami weryfikacji nip_hash, status, check_result) powstaje w 0043.

GRANT SELECT, INSERT, UPDATE ON counterparties TO app_rw;

INSERT INTO instance_settings (key, value)
VALUES ('payments', '{"whitelist_threshold_minor": 1500000, "mpp_threshold_minor": 1500000}'::jsonb)
ON CONFLICT (key) DO NOTHING;
