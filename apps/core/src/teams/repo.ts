import { randomUUID } from 'node:crypto';
import type { Queryable } from '../safety/counter-store.js';

// M2-T06: repozytorium zespolow. Osoba wylacznie po id (PII w pii_vault).

export type TeamRole = 'lead' | 'member';
export type PersonKind = 'human' | 'agent';

export interface TeamMemberRow {
  personId: string;
  kind: PersonKind;
  role: TeamRole;
}

export interface TeamRow {
  id: string;
  name: string;
  projectRef: string | null;
  members: TeamMemberRow[];
}

export type AddMemberResult = 'added' | 'updated' | 'unknown_team' | 'unknown_person';

export interface TeamRepo {
  list(): Promise<TeamRow[]>;
  get(id: string): Promise<TeamRow | null>;
  create(input: { name: string; projectRef: string | null }): Promise<TeamRow>;
  addMember(teamId: string, personId: string, role: TeamRole): Promise<AddMemberResult>;
  removeMember(teamId: string, personId: string): Promise<boolean>;
}

export class InMemoryTeamRepo implements TeamRepo {
  private readonly teams = new Map<string, TeamRow>();
  constructor(private readonly people: ReadonlyMap<string, PersonKind> = new Map()) {}

  async list(): Promise<TeamRow[]> {
    return [...this.teams.values()].map(clone);
  }
  async get(id: string): Promise<TeamRow | null> {
    const t = this.teams.get(id);
    return t ? clone(t) : null;
  }
  async create(input: { name: string; projectRef: string | null }): Promise<TeamRow> {
    const t: TeamRow = { id: randomUUID(), name: input.name, projectRef: input.projectRef, members: [] };
    this.teams.set(t.id, t);
    return clone(t);
  }
  async addMember(teamId: string, personId: string, role: TeamRole): Promise<AddMemberResult> {
    const t = this.teams.get(teamId);
    if (!t) return 'unknown_team';
    const kind = this.people.get(personId);
    if (!kind) return 'unknown_person';
    const m = t.members.find((x) => x.personId === personId);
    if (m) {
      m.role = role;
      return 'updated';
    }
    t.members.push({ personId, kind, role });
    return 'added';
  }
  async removeMember(teamId: string, personId: string): Promise<boolean> {
    const t = this.teams.get(teamId);
    if (!t) return false;
    const n = t.members.length;
    t.members = t.members.filter((x) => x.personId !== personId);
    return t.members.length < n;
  }
}

const clone = (t: TeamRow): TeamRow => ({ ...t, members: t.members.map((m) => ({ ...m })) });

export class PgTeamRepo implements TeamRepo {
  constructor(private readonly db: Queryable) {}

  private async members(ids: string[]): Promise<Map<string, TeamMemberRow[]>> {
    const out = new Map<string, TeamMemberRow[]>();
    if (ids.length === 0) return out;
    const r = await this.db.query(
      `SELECT tm.team_id, tm.person_id, tm.role, p.kind
         FROM team_members tm JOIN people p ON p.id = tm.person_id
        WHERE tm.team_id = ANY($1::uuid[]) ORDER BY tm.added_at, tm.person_id`,
      [ids],
    );
    for (const x of r.rows) {
      const k = String(x['team_id']);
      const list = out.get(k) ?? [];
      list.push({ personId: String(x['person_id']), kind: x['kind'] as PersonKind, role: x['role'] as TeamRole });
      out.set(k, list);
    }
    return out;
  }

  async list(): Promise<TeamRow[]> {
    const r = await this.db.query('SELECT id, name, project_ref FROM teams ORDER BY created_at, id');
    const ids = r.rows.map((x) => String(x['id']));
    const ms = await this.members(ids);
    return r.rows.map((x) => toTeam(x, ms.get(String(x['id'])) ?? []));
  }

  async get(id: string): Promise<TeamRow | null> {
    const r = await this.db.query('SELECT id, name, project_ref FROM teams WHERE id = $1', [id]);
    const row = r.rows[0];
    if (!row) return null;
    const ms = await this.members([id]);
    return toTeam(row, ms.get(id) ?? []);
  }

  async create(input: { name: string; projectRef: string | null }): Promise<TeamRow> {
    const r = await this.db.query('INSERT INTO teams (name, project_ref) VALUES ($1, $2) RETURNING id, name, project_ref', [
      input.name,
      input.projectRef,
    ]);
    return toTeam(r.rows[0] as Record<string, unknown>, []);
  }

  async addMember(teamId: string, personId: string, role: TeamRole): Promise<AddMemberResult> {
    const t = await this.db.query('SELECT 1 FROM teams WHERE id = $1', [teamId]);
    if (t.rows.length === 0) return 'unknown_team';
    const p = await this.db.query('SELECT 1 FROM people WHERE id = $1', [personId]);
    if (p.rows.length === 0) return 'unknown_person';
    const r = await this.db.query(
      `INSERT INTO team_members (team_id, person_id, role) VALUES ($1, $2, $3)
       ON CONFLICT (team_id, person_id) DO UPDATE SET role = EXCLUDED.role
       RETURNING (xmax = 0) AS inserted`,
      [teamId, personId, role],
    );
    return r.rows[0]?.['inserted'] === true ? 'added' : 'updated';
  }

  async removeMember(teamId: string, personId: string): Promise<boolean> {
    const r = await this.db.query('DELETE FROM team_members WHERE team_id = $1 AND person_id = $2 RETURNING 1', [
      teamId,
      personId,
    ]);
    return r.rows.length > 0;
  }
}

function toTeam(x: Record<string, unknown>, members: TeamMemberRow[]): TeamRow {
  return {
    id: String(x['id']),
    name: String(x['name']),
    projectRef: x['project_ref'] === null || x['project_ref'] === undefined ? null : String(x['project_ref']),
    members,
  };
}
