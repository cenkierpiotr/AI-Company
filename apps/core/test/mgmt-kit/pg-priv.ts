import type pg from 'pg';

/** Czy rola app_rw ma DELETE na tabeli (migracje: brak DELETE poza jawnie wskazanymi). */
export async function appRwCanDelete(pool: pg.Pool, table: string): Promise<boolean> {
  const r = await pool.query(`SELECT has_table_privilege('app_rw', $1, 'DELETE') AS d`, [table]);
  return r.rows[0].d as boolean;
}

/** Kolumny tabeli, na ktorych app_rw ma UPDATE (posortowane). */
export async function appRwUpdatableColumns(pool: pg.Pool, table: string): Promise<string[]> {
  const r = await pool.query(
    `SELECT column_name FROM information_schema.columns
      WHERE table_schema = 'public' AND table_name = $1 AND has_column_privilege('app_rw', $1, column_name, 'UPDATE')
      ORDER BY column_name`,
    [table],
  );
  return r.rows.map((x) => String(x.column_name));
}

export async function tableColumns(pool: pg.Pool, table: string): Promise<string[]> {
  const r = await pool.query(`SELECT column_name FROM information_schema.columns WHERE table_schema = 'public' AND table_name = $1`, [table]);
  return r.rows.map((x) => String(x.column_name));
}
