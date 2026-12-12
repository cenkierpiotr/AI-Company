import type postgres from 'postgres';

function lit(v: string): string {
  return `'${v.replace(/'/g, "''")}'`;
}

// Idempotentnie tworzy login aplikacyjny (czlonek app_rw) z haslem z sekretu. Wywolywac adminem.
export async function provisionAppLogin(sql: postgres.Sql, user: string, password: string, group: 'app_rw' | 'app_worker' = 'app_rw'): Promise<void> {
  if (!/^[a-z_][a-z0-9_]{0,62}$/.test(user)) throw new Error('Niepoprawna nazwa roli aplikacyjnej');
  if (!password) throw new Error('Puste haslo roli aplikacyjnej');
  await sql.unsafe(
    `DO $do$ BEGIN
       IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = ${lit(user)}) THEN
         EXECUTE format('CREATE ROLE %I LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS PASSWORD %L', ${lit(user)}, ${lit(password)});
       ELSE
         EXECUTE format('ALTER ROLE %I LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS PASSWORD %L', ${lit(user)}, ${lit(password)});
       END IF;
       EXECUTE format('GRANT ${group} TO %I', ${lit(user)});
     END $do$`,
  );
}
