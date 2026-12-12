-- Audyt v3 (P1-3): worker agentow lacy sie osobna rola app_worker (nie app_rw), bo app_rw ma INSERT/UPDATE
-- na processors (rejestr umow powierzenia). Worker potrzebuje tylko kolejki zadan i odczytu kilku tabel.
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'app_worker') THEN
    CREATE ROLE app_worker NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS;
  END IF;
END
$$;

GRANT SELECT, UPDATE ON tasks TO app_worker;
GRANT SELECT ON agents, processors, kill_switches, instance_settings TO app_worker;
