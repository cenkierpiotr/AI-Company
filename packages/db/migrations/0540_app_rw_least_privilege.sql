-- BLOKER 3 (audyt gotowosci produkcyjnej 2026-12-07): app_rw mial pelny CRUD na ok. 25 modulach
-- (payment_*, mcp_call_audit, llm_calls itd.), bo REVOKE z 0451 obejmowalo tylko czesc prefiksow.
-- Ta migracja odwraca model: WSZYSTKIE tabele schematu public (poza jawna lista) traca UPDATE/DELETE/TRUNCATE
-- na poziomie tabeli dla app_rw. ACL kolumn zostaje jak w 0451 (REVOKE UPDATE zdejmuje tez ACL kolumn,
-- wiec zapamietujemy kolumnowe GRANT UPDATE i nadajemy je ponownie).
-- Lista wyjatkow (kod w apps/*/src robi UPDATE/DELETE) jest zsynchronizowana z
-- packages/db/test/helpers/app-rw-privileges.ts (test app-rw-privileges.test.ts pilnuje zgodnosci).
DO $$
DECLARE
  keep_update text[] := ARRAY['address_book_contacts', 'agent_accreditations', 'agent_identities', 'agent_photos', 'agents', 'ai_literacy_records', 'audit_anchors', 'audit_head', 'ai_systems', 'approval_codes', 'approvals', 'case_owners', 'channel_dispatches', 'channel_send_log', 'counterparties', 'delegations', 'dept_queue_items', 'document_number_counters', 'documents', 'handovers', 'incidents', 'instance_settings', 'intents', 'internal_threads', 'kill_switches', 'letterhead_templates', 'mcp_taint_ledger', 'notification_queue', 'outbox', 'people', 'policies', 'process_instances', 'process_step_runs', 'processors', 'push_subscriptions', 'queue_escalations', 'rate_counters', 'retention_job_runs', 'retention_policies', 'sales_invoice_counters', 'shared_mailbox_members', 'shared_mailboxes', 'skill_versions', 'skills', 'subject_keys', 'tasks', 'team_members', 'user_accounts', 'user_sessions', 'webauthn_credentials', 'whistle_reports'];
  keep_delete text[] := ARRAY['crm_consents', 'crm_contacts', 'crm_deals', 'document_workflows', 'erp_import_claims', 'hr_leave_requests', 'hr_onboarding_items', 'incidents', 'marketing_audience', 'marketing_responses', 'marketing_unsubscribes', 'mcp_taint_ledger', 'payroll_timesheets', 'project_absences', 'project_assignments', 'push_subscriptions', 'queue_escalation_chain', 'rate_counters', 'retention_job_runs', 'shared_mailbox_members', 'statutory_deadlines', 'team_members'];
  t record;
  cols text;
BEGIN
  FOR t IN
    SELECT c.relname
    FROM pg_class c
    JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public' AND c.relkind IN ('r', 'p')
  LOOP
    SELECT string_agg(quote_ident(a.attname), ', ' ORDER BY a.attnum) INTO cols
    FROM pg_attribute a, aclexplode(a.attacl) x
    WHERE a.attrelid = format('public.%I', t.relname)::regclass AND a.attnum > 0 AND NOT a.attisdropped
      AND x.grantee = 'app_rw'::regrole AND x.privilege_type = 'UPDATE';
    IF NOT (t.relname = ANY (keep_update)) THEN
      EXECUTE format('REVOKE UPDATE ON %I FROM app_rw', t.relname);
    END IF;
    IF NOT (t.relname = ANY (keep_delete)) THEN
      EXECUTE format('REVOKE DELETE ON %I FROM app_rw', t.relname);
    END IF;
    EXECUTE format('REVOKE TRUNCATE ON %I FROM app_rw', t.relname);
    IF cols IS NOT NULL AND NOT (t.relname = ANY (keep_update)) THEN
      EXECUTE format('GRANT UPDATE (%s) ON %I TO app_rw', cols, t.relname);
    END IF;
  END LOOP;
END
$$;

-- Nowe tabele (tworzone rola admina migracji) dostaja od teraz tylko SELECT i INSERT.
-- Tabela wymagajaca UPDATE/DELETE musi miec jawny GRANT w swojej migracji oraz wpis na liscie wyjatkow
-- w packages/db/test/helpers/app-rw-privileges.ts (inaczej test app-rw-privileges.test.ts pada).
ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE UPDATE, DELETE, TRUNCATE ON TABLES FROM app_rw;
