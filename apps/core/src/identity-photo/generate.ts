import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parse } from 'yaml';
import { OmniusClient } from './omnius-client.js';
import { requestAgentPhoto } from './service.js';
import type { PhotoStatus, PhotoStore } from './store.js';

export interface RolePhotoPlan {
  /** Nazwa agenta z agents/**\/*.yaml (klucz mapowania na identity_id). */
  name: string;
  roleHint: string;
  file: string;
}

function walk(dir: string): string[] {
  const out: string[] = [];
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, e.name);
    if (e.isDirectory()) out.push(...walk(p));
    else if (e.name.endsWith('.yaml')) out.push(p);
  }
  return out.sort();
}

// Plan zdjec: jedna pozycja na role z agents/**/*.yaml (pola name i role). Pliki bez obu pol sa pomijane.
export function planRolePhotos(agentsDir: string): RolePhotoPlan[] {
  const plans: RolePhotoPlan[] = [];
  for (const file of walk(agentsDir)) {
    const doc: unknown = parse(readFileSync(file, 'utf8'));
    if (typeof doc !== 'object' || doc === null) continue;
    const { name, role } = doc as { name?: unknown; role?: unknown };
    if (typeof name !== 'string' || typeof role !== 'string') continue;
    // Wskazowka do promptu: tylko pierwsze zdanie roli, bez danych firmy.
    const roleHint = (role.split(/[;.]/)[0] ?? role).trim().slice(0, 160);
    plans.push({ name, roleHint, file });
  }
  return plans;
}

export interface RolePhotoResult {
  name: string;
  jobId?: string;
  status: PhotoStatus | 'skipped_no_identity';
}

// Zlecenie zdjec przez API Omniusa (jedyna droga). identityIds: nazwa agenta -> agent_identities.id.
export async function generateRolePhotos(
  deps: { client: OmniusClient; store: PhotoStore },
  plans: readonly RolePhotoPlan[],
  identityIds: Readonly<Record<string, string>>,
): Promise<RolePhotoResult[]> {
  const results: RolePhotoResult[] = [];
  for (const p of plans) {
    const identityId = identityIds[p.name];
    if (!identityId) {
      results.push({ name: p.name, status: 'skipped_no_identity' });
      continue;
    }
    const r = await requestAgentPhoto(deps, { identityId, roleHint: p.roleHint });
    results.push({ name: p.name, jobId: r.jobId, status: r.status });
  }
  return results;
}
