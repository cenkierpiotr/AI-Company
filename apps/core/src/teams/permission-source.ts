import type { Queryable } from '../safety/counter-store.js';
import type { PermissionSource } from './routes.js';

// M2-T06: zrodlo uprawnien osoby. Czlowiek: karta stanowiskowa (najnowsza wersja). Agent dodatkowo:
// gorny limit z manifestu (spec_yaml); brak manifestu lub sekcji `permissions` = pusty limit (fail closed).

export function parseManifestPermissions(specYaml: string | null | undefined): string[] {
  if (!specYaml) return [];
  const clean = (s: string): string => s.trim().replace(/^["']|["']$/g, '');
  const lines = specYaml.split('\n');
  for (let i = 0; i < lines.length; i++) {
    const m = /^permissions:\s*(.*)$/.exec(lines[i] ?? '');
    if (!m) continue;
    const rest = (m[1] ?? '').trim();
    if (rest.startsWith('[') && rest.endsWith(']')) {
      return rest.slice(1, -1).split(',').map(clean).filter(Boolean);
    }
    const out: string[] = [];
    for (let j = i + 1; j < lines.length; j++) {
      const item = /^\s+-\s+(.+)$/.exec(lines[j] ?? '');
      if (!item) break;
      out.push(clean(item[1] ?? ''));
    }
    return out.filter(Boolean);
  }
  return [];
}

export class PgPermissionSource implements PermissionSource {
  constructor(private readonly db: Queryable) {}

  async of(personId: string): Promise<{ permissions: readonly string[]; manifestPermissions?: readonly string[] }> {
    const r = await this.db.query(
      `SELECT p.kind,
              (SELECT jc.permissions FROM job_cards jc WHERE jc.position_id = p.position_id ORDER BY jc.version DESC LIMIT 1) AS card_permissions,
              (SELECT m.spec_yaml FROM agents a JOIN agent_manifests m ON m.id = a.manifest_id WHERE a.person_id = p.id) AS spec_yaml
         FROM people p WHERE p.id = $1`,
      [personId],
    );
    const row = r.rows[0];
    if (!row) return { permissions: [] };
    const raw = row['card_permissions'];
    const permissions = Array.isArray(raw) ? raw.filter((x): x is string => typeof x === 'string') : [];
    if (row['kind'] === 'agent') return { permissions, manifestPermissions: parseManifestPermissions(row['spec_yaml'] as string | null) };
    return { permissions };
  }
}
