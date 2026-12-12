import type { AuditSink, Clock } from '@acos/contracts';
import type { Queryable } from '../safety/counter-store.js';
import { isQuietHours, type NightModeSettings } from '../settings/night-mode.js';
import { localParts, zonedToUtc } from '../time/zone.js';

// M2-T13: retencja logow minimum 6 miesiecy (AI Act art. 12, rozliczalnosc RODO). Minimum pilnuje
// aplikacja (RetentionPolicyService i clamp w zadaniu) oraz CHECK w bazie (0033). Czyszczenie
// uruchamia sie wylacznie poza cisza nocna, liczona w strefie z ustawien (Europe/Warsaw).

export const MIN_RETENTION_MONTHS = 6;
const TABLE_NAME = /^[a-z][a-z0-9_]{0,62}$/;

export interface RetentionPolicy {
  tableName: string;
  months: number;
}

export interface RetentionStore {
  upsert(tableName: string, months: number): Promise<void>;
  list(): Promise<RetentionPolicy[]>;
}

export interface Purger {
  /** Usuwa wpisy starsze niz cutoff z wskazanej tabeli; zwraca liczbe usunietych. */
  purge(tableName: string, cutoff: Date): Promise<number>;
}

export class RetentionPolicyService {
  constructor(private readonly store: RetentionStore) {}

  async set(tableName: string, months: number): Promise<void> {
    if (!TABLE_NAME.test(tableName)) throw new Error(`Niepoprawna nazwa tabeli retencji: ${tableName}`);
    if (!Number.isInteger(months) || months < MIN_RETENTION_MONTHS) {
      throw new Error(`Retencja logow nie moze byc krotsza niz ${MIN_RETENTION_MONTHS} miesiecy (podano ${months}).`);
    }
    await this.store.upsert(tableName, months);
  }

  list(): Promise<RetentionPolicy[]> {
    return this.store.list();
  }
}

/** Odejmuje pelne miesiace kalendarzowe zachowujac czas scienny w strefie. */
export function subtractMonths(now: Date, months: number, tz: string): Date {
  const p = localParts(now, tz);
  const total = p.year * 12 + (p.month - 1) - months;
  const year = Math.floor(total / 12);
  const month = (total % 12) + 1;
  const lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
  return zonedToUtc(
    { year, month, day: Math.min(p.day, lastDay), hour: p.hour, minute: p.minute, second: p.second },
    now.getUTCMilliseconds(),
    tz,
  );
}

export interface PurgeResult {
  ran: boolean;
  deleted: number;
}

export async function runRetentionPurge(deps: {
  clock: Clock;
  store: RetentionStore;
  purger: Purger;
  settings: () => NightModeSettings;
}): Promise<PurgeResult> {
  const now = deps.clock.now();
  const s = deps.settings();
  if (isQuietHours(now, s)) return { ran: false, deleted: 0 };
  let deleted = 0;
  for (const pol of await deps.store.list()) {
    const months = Math.max(pol.months, MIN_RETENTION_MONTHS);
    deleted += await deps.purger.purge(pol.tableName, subtractMonths(now, months, s.tz));
  }
  return { ran: true, deleted };
}

export class InMemoryRetentionStore implements RetentionStore {
  private readonly rows = new Map<string, number>();
  async upsert(tableName: string, months: number): Promise<void> {
    this.rows.set(tableName, months);
  }
  /** Tylko do testow: pomija walidacje, symuluje zepsuty wiersz. */
  upsertRaw(tableName: string, months: number): Promise<void> {
    return this.upsert(tableName, months);
  }
  async list(): Promise<RetentionPolicy[]> {
    return [...this.rows].map(([tableName, months]) => ({ tableName, months }));
  }
}

export class PgRetentionStore implements RetentionStore {
  constructor(private readonly db: Queryable) {}
  async upsert(tableName: string, months: number): Promise<void> {
    await this.db.query(
      `INSERT INTO retention_policies (table_name, months) VALUES ($1, $2)
       ON CONFLICT (table_name) DO UPDATE SET months = EXCLUDED.months, updated_at = now()`,
      [tableName, months],
    );
  }
  async list(): Promise<RetentionPolicy[]> {
    const res = await this.db.query(`SELECT table_name, months FROM retention_policies ORDER BY table_name`);
    return res.rows.map((r) => ({ tableName: String(r['table_name']), months: Number(r['months']) }));
  }
}

/** Stały aktor audytu czyszczenia retencji (system). */
export const RETENTION_PURGE_ACTOR = '00000000-0000-4000-8000-000000000a13';
const SHRED_BATCH = 200;

export interface PgPurgerDeps {
  db: Queryable;
  audit: AuditSink;
  clock: Clock;
  /** Crypto-shredding klucza podmiotu (SubjectKeys.shred). */
  shred: (subjectId: string) => Promise<void>;
  tz?: string;
}

/**
 * Czyszczenie po retencji. Obslugiwane cele:
 *  - incidents: usuwa wylacznie ZAMKNIETE incydenty (z terminami); otwarte nigdy.
 *  - subject_keys: crypto-shredding kluczy podmiotow bez nowych danych w oknie retencji,
 *    pomijajac podmioty z wpisem w people; calosc wstrzymana, gdy istnieje otwarty incydent.
 * Inne tabele (w tym audit_log, lancuch hashy) sa pomijane z wpisem audytu. Kazde wywolanie jest audytowane.
 */
export class PgPurger implements Purger {
  private readonly tz: string;
  constructor(private readonly d: PgPurgerDeps) {
    this.tz = d.tz ?? 'Europe/Warsaw';
  }

  async purge(tableName: string, cutoff: Date): Promise<number> {
    const latest = subtractMonths(this.d.clock.now(), MIN_RETENTION_MONTHS, this.tz);
    if (cutoff.getTime() > latest.getTime()) {
      throw new Error(`Cutoff ${cutoff.toISOString()} narusza minimalna retencje ${MIN_RETENTION_MONTHS} miesiecy.`);
    }
    if (tableName === 'incidents') return this.done(tableName, 'delete', await this.purgeIncidents(cutoff));
    if (tableName === 'subject_keys') {
      const r = await this.purgeSubjects(cutoff);
      return r === null ? this.skip(tableName, 'open_incident') : this.done(tableName, 'shred', r);
    }
    return this.skip(tableName, 'unsupported_table');
  }

  private async purgeIncidents(cutoff: Date): Promise<number> {
    const res = await this.d.db.query(
      `WITH old AS (SELECT id FROM incidents WHERE status = 'closed' AND updated_at < $1),
            dl AS (DELETE FROM statutory_deadlines WHERE incident_id IN (SELECT id FROM old) RETURNING 1),
            inc AS (DELETE FROM incidents WHERE id IN (SELECT id FROM old) AND status = 'closed' RETURNING 1)
       SELECT (SELECT count(*) FROM inc) AS n`,
      [cutoff],
    );
    return Number(res.rows[0]?.['n'] ?? 0);
  }

  /** null gdy wstrzymano z powodu otwartego incydentu. */
  private async purgeSubjects(cutoff: Date): Promise<number | null> {
    const open = await this.d.db.query(`SELECT 1 FROM incidents WHERE status = 'open' LIMIT 1`);
    if (open.rows.length > 0) return null;
    const res = await this.d.db.query(
      `SELECT k.subject_id FROM subject_keys k
        WHERE k.destroyed_at IS NULL AND k.created_at < $1
          AND NOT EXISTS (SELECT 1 FROM pii_vault v WHERE v.subject_id = k.subject_id AND v.created_at >= $1)
          AND NOT EXISTS (SELECT 1 FROM people p JOIN pii_vault v2 ON v2.id = p.display_name_ref WHERE v2.subject_id = k.subject_id)
        ORDER BY k.created_at LIMIT ${SHRED_BATCH}`,
      [cutoff],
    );
    let n = 0;
    for (const r of res.rows) {
      const subjectId = String(r['subject_id']);
      await this.d.shred(subjectId);
      await this.audit({ kind: 'shred', scope: 'subject_keys', subject_id: subjectId, count: 1, result: 'ok' });
      n += 1;
    }
    return n;
  }

  private async done(table: string, kind: string, count: number): Promise<number> {
    await this.audit({ kind, scope: table, count, result: 'ok' });
    return count;
  }

  private async skip(table: string, reason: string): Promise<number> {
    await this.audit({ kind: 'skip', scope: table, count: 0, result: 'skipped', reason_code: reason });
    return 0;
  }

  private audit(meta: Record<string, unknown>): Promise<void> {
    return this.d.audit.append({ actor: { kind: 'system', id: RETENTION_PURGE_ACTOR }, action: 'retention.purge', meta });
  }
}
