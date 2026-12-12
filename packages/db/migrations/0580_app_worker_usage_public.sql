-- Audyt v4 (P2-6): app_worker mial USAGE na schemacie public tylko przez domyslne uprawnienie PUBLIC.
-- Jawny GRANT, aby rola nie zalezala od ustawien PUBLIC (hardening schematu). Idempotentne; 0570 bez zmian.
GRANT USAGE ON SCHEMA public TO app_worker;
