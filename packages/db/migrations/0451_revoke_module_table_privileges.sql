-- Domyslne uprawnienia z 0000_init (ALTER DEFAULT PRIVILEGES ... TO app_rw) nadaja kazdej nowej tabeli
-- SELECT/INSERT/UPDATE/DELETE, wiec migracje modulow z samym GRANT (bez REVOKE) zostawialy tabelowe
-- UPDATE i DELETE (append-only i kolumnowe UPDATE nie dzialaly). Zdejmujemy uprawnienia tabelowe;
-- kolumnowe GRANT UPDATE (kolumny) z migracji modulow zostaja (ACL kolumn jest osobny).
-- Wyjatki z DELETE: hr_onboarding_items, hr_leave_requests, payroll_timesheets (jawny GRANT DELETE w ich migracjach).
DO $$
DECLARE
  t record;
  cols text;
BEGIN
  FOR t IN
    SELECT c.relname
    FROM pg_class c
    JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public' AND c.relkind = 'r'
      AND (c.relname ~ '^(hr|ins|itsm|ledger|payroll|pol|qms|isms|webhook)_' OR c.relname = 'ai_hr_role_drafts')
  LOOP
    -- REVOKE UPDATE na tabeli zdejmuje tez ACL kolumn, wiec zapamietujemy jawne GRANT UPDATE (kolumny) dla app_rw.
    SELECT string_agg(quote_ident(a.attname), ', ' ORDER BY a.attnum) INTO cols
    FROM pg_attribute a, aclexplode(a.attacl) x
    WHERE a.attrelid = format('public.%I', t.relname)::regclass AND a.attnum > 0 AND NOT a.attisdropped
      AND x.grantee = 'app_rw'::regrole AND x.privilege_type = 'UPDATE';
    EXECUTE format('REVOKE UPDATE, DELETE, TRUNCATE ON %I FROM app_rw', t.relname);
    IF cols IS NOT NULL THEN
      EXECUTE format('GRANT UPDATE (%s) ON %I TO app_rw', cols, t.relname);
    END IF;
    IF t.relname IN ('hr_onboarding_items', 'hr_leave_requests', 'payroll_timesheets') THEN
      EXECUTE format('GRANT DELETE ON %I TO app_rw', t.relname);
    END IF;
  END LOOP;
END
$$;

-- crm_consents: dziennik tylko dopisywany (DELETE zostaje z 0171 dla wymazania RODO).
REVOKE UPDATE, TRUNCATE ON crm_consents FROM app_rw;
