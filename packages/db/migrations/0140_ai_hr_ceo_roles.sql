-- M6-T05/T06: role DB dla AI HR i AI CEO. Tylko odczyt tabel agentowych i metryk kosztow;
-- zadnego dostepu do tabel osobowych (people, team_members, pii_vault itd.). Hasla nadaje wdrozenie.
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'acos_ai_hr') THEN
    CREATE ROLE acos_ai_hr NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'acos_ai_ceo') THEN
    CREATE ROLE acos_ai_ceo NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT;
  END IF;
END
$$;

GRANT USAGE ON SCHEMA public TO acos_ai_hr, acos_ai_ceo;
REVOKE CREATE ON SCHEMA public FROM acos_ai_hr, acos_ai_ceo;

-- Najpierw odbieramy wszystko na tabelach osobowych (obrona wglab, rowniez po przyszlych zmianach).
REVOKE ALL ON people, team_members, teams, pii_vault, data_subjects, subject_keys, shred_log, user_accounts
  FROM acos_ai_hr, acos_ai_ceo;

GRANT SELECT ON agent_manifests, agents, agent_accreditations TO acos_ai_hr, acos_ai_ceo;
GRANT SELECT ON process_metrics TO acos_ai_ceo;
