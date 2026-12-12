// M2-T01: model organizacyjny, czysta logika walidacji i budowy drzewa (bez dostępu do bazy).
// Lustro ograniczeń bazy (0002_org, 0021_org_ext): agent nigdy nie jest przełożonym człowieka.

export type PersonKind = 'human' | 'agent';

export interface OrgPerson {
  id: string;
  kind: PersonKind;
  managerId: string | null;
}

export interface OrgUnitNode {
  id: string;
  parentId: string | null;
}

export type OrgViolationCode =
  | 'AGENT_MANAGER_FORBIDDEN'
  | 'MANAGER_CYCLE'
  | 'SELF_MANAGER'
  | 'UNKNOWN_PERSON'
  | 'UNIT_CYCLE';

export class OrgViolation extends Error {
  constructor(
    readonly code: OrgViolationCode,
    message: string,
  ) {
    super(message);
    this.name = 'OrgViolation';
  }
}

export interface TreeNode {
  id: string;
  kind: PersonKind;
  children: TreeNode[];
}

function personMapOf(people: readonly OrgPerson[]): Map<string, OrgPerson> {
  return new Map(people.map((p) => [p.id, p]));
}

export function validateManagerChange(
  people: readonly OrgPerson[],
  personId: string,
  newManagerId: string | null,
): void {
  if (newManagerId === null) return;
  const map = personMapOf(people);
  const person = map.get(personId);
  if (!person) throw new OrgViolation('UNKNOWN_PERSON', `Nie znaleziono osoby: ${personId}`);
  const manager = map.get(newManagerId);
  if (!manager) throw new OrgViolation('UNKNOWN_PERSON', `Nie znaleziono przełożonego: ${newManagerId}`);
  if (personId === newManagerId) {
    throw new OrgViolation('SELF_MANAGER', `Osoba ${personId} nie może być własnym przełożonym`);
  }
  if (person.kind === 'human' && manager.kind === 'agent') {
    throw new OrgViolation(
      'AGENT_MANAGER_FORBIDDEN',
      `Przełożonym człowieka (${personId}) nie może być agent (${manager.id})`,
    );
  }
  const seen = new Set<string>();
  let cursor: string | null = newManagerId;
  while (cursor !== null) {
    if (cursor === personId) {
      throw new OrgViolation('MANAGER_CYCLE', `Przełożony ${newManagerId} utworzyłby cykl dla ${personId}`);
    }
    if (seen.has(cursor)) break;
    seen.add(cursor);
    cursor = map.get(cursor)?.managerId ?? null;
  }
}

export function validateKindChange(people: readonly OrgPerson[], personId: string, newKind: PersonKind): void {
  if (newKind !== 'agent') return;
  if (!people.some((p) => p.id === personId)) {
    throw new OrgViolation('UNKNOWN_PERSON', `Nie znaleziono osoby: ${personId}`);
  }
  const sub = people.find((p) => p.managerId === personId && p.kind === 'human');
  if (sub) {
    throw new OrgViolation(
      'AGENT_MANAGER_FORBIDDEN',
      `Osoba ${personId} jest przełożonym człowieka (${sub.id}), nie może zostać agentem`,
    );
  }
}

export function validateUnitParentChange(
  units: readonly OrgUnitNode[],
  unitId: string,
  newParentId: string | null,
): void {
  if (newParentId === null) return;
  const map = new Map(units.map((u) => [u.id, u]));
  if (!map.has(unitId)) throw new OrgViolation('UNKNOWN_PERSON', `Nie znaleziono jednostki: ${unitId}`);
  if (!map.has(newParentId)) throw new OrgViolation('UNKNOWN_PERSON', `Nie znaleziono jednostki nadrzędnej: ${newParentId}`);
  const seen = new Set<string>();
  let cursor: string | null = newParentId;
  while (cursor !== null) {
    if (cursor === unitId) throw new OrgViolation('UNIT_CYCLE', `Jednostka ${unitId} utworzyłaby cykl w drzewie`);
    if (seen.has(cursor)) break;
    seen.add(cursor);
    cursor = map.get(cursor)?.parentId ?? null;
  }
}

// Osoby leżące na cyklu (z danych wejściowych, które powinny być już czyste).
function cycleMembers(map: Map<string, OrgPerson>): Set<string> {
  const result = new Set<string>();
  for (const start of map.keys()) {
    const path: string[] = [];
    const index = new Map<string, number>();
    let cursor: string | null = start;
    while (cursor !== null && map.has(cursor)) {
      const at = index.get(cursor);
      if (at !== undefined) {
        for (const id of path.slice(at)) result.add(id);
        break;
      }
      index.set(cursor, path.length);
      path.push(cursor);
      cursor = map.get(cursor)!.managerId;
    }
  }
  return result;
}

export function buildManagerTree(people: readonly OrgPerson[]): { roots: TreeNode[] } {
  const map = personMapOf(people);
  const cyc = cycleMembers(map);
  const valid = people.filter((p) => !cyc.has(p.id));
  const byParent = new Map<string, OrgPerson[]>();
  const roots: OrgPerson[] = [];
  for (const p of valid) {
    if (p.managerId === null || !map.has(p.managerId) || cyc.has(p.managerId)) roots.push(p);
    else byParent.set(p.managerId, [...(byParent.get(p.managerId) ?? []), p]);
  }
  const byId = (a: OrgPerson, b: OrgPerson): number => a.id.localeCompare(b.id);
  const toNode = (p: OrgPerson): TreeNode => ({
    id: p.id,
    kind: p.kind,
    children: (byParent.get(p.id) ?? []).sort(byId).map(toNode),
  });
  return { roots: roots.sort(byId).map(toNode) };
}

export function chainOfCommand(people: readonly OrgPerson[], personId: string): string[] {
  const map = personMapOf(people);
  const result: string[] = [];
  const seen = new Set<string>([personId]);
  let cursor: string | null = map.get(personId)?.managerId ?? null;
  while (cursor !== null && !seen.has(cursor) && map.has(cursor)) {
    seen.add(cursor);
    result.push(cursor);
    cursor = map.get(cursor)!.managerId;
  }
  return result;
}
