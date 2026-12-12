import type { Role } from '@acos/contracts';
import type { AuditPool } from '../audit/pool.js';

export interface Account {
  id: string;
  personId: string;
  login: string;
  role: Role;
  isActive: boolean;
  passwordHash: string | null;
}

export interface AccountStore {
  findByLogin(login: string): Promise<Account | undefined>;
  findById(id: string): Promise<Account | undefined>;
  findByPersonId(personId: string): Promise<Account | undefined>;
  updatePasswordHash(id: string, hash: string): Promise<void>;
}

export class InMemoryAccountStore implements AccountStore {
  private readonly rows = new Map<string, Account>();
  add(a: Omit<Account, 'passwordHash'> & { passwordHash?: string | null }): void {
    this.rows.set(a.id, { ...a, passwordHash: a.passwordHash ?? null });
  }
  setActive(id: string, isActive: boolean): void {
    const a = this.rows.get(id);
    if (a) a.isActive = isActive;
  }
  async findByLogin(login: string): Promise<Account | undefined> {
    for (const a of this.rows.values()) if (a.login === login) return { ...a };
    return undefined;
  }
  async findById(id: string): Promise<Account | undefined> {
    const a = this.rows.get(id);
    return a ? { ...a } : undefined;
  }
  async findByPersonId(personId: string): Promise<Account | undefined> {
    for (const a of this.rows.values()) if (a.personId === personId) return { ...a };
    return undefined;
  }
  async updatePasswordHash(id: string, hash: string): Promise<void> {
    const a = this.rows.get(id);
    if (a) a.passwordHash = hash;
  }
}

interface Row {
  id: string;
  person_id: string;
  login: string;
  role: Role;
  is_active: boolean;
  password_hash: string | null;
}
const COLS = 'id, person_id, login, role, is_active, password_hash';
const map = (r: Row): Account => ({
  id: r.id,
  personId: r.person_id,
  login: r.login,
  role: r.role,
  isActive: r.is_active,
  passwordHash: r.password_hash,
});

export class PgAccountStore implements AccountStore {
  constructor(private readonly pool: AuditPool) {}
  async findByLogin(login: string): Promise<Account | undefined> {
    const r = await this.pool.query(`SELECT ${COLS} FROM user_accounts WHERE login = $1`, [login]);
    const row = r.rows[0] as Row | undefined;
    return row ? map(row) : undefined;
  }
  async findById(id: string): Promise<Account | undefined> {
    const r = await this.pool.query(`SELECT ${COLS} FROM user_accounts WHERE id = $1`, [id]);
    const row = r.rows[0] as Row | undefined;
    return row ? map(row) : undefined;
  }
  async findByPersonId(personId: string): Promise<Account | undefined> {
    const r = await this.pool.query(`SELECT ${COLS} FROM user_accounts WHERE person_id = $1 ORDER BY is_active DESC, id LIMIT 1`, [personId]);
    const row = r.rows[0] as Row | undefined;
    return row ? map(row) : undefined;
  }
  async updatePasswordHash(id: string, hash: string): Promise<void> {
    await this.pool.query('UPDATE user_accounts SET password_hash = $2 WHERE id = $1', [id, hash]);
  }
}
