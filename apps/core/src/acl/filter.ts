// M5-T07: ACL dokumentow i wiedzy. Deny by default: brak wpisu = brak dostepu.
// Predykat SQL jest wstawiany do zapytania hybrydowego (WHERE, przed rankingiem), nie stosowany po wyniku.
export type SubjectType = 'person' | 'team' | 'org_unit' | 'agent';
export type Permission = 'read' | 'write';

export interface AclEntry {
  subjectType: SubjectType;
  subjectId: string;
  permission: Permission;
}

/** Podmiot pytajacy: czlowiek lub agent wraz z czlonkostwem w zespolach i jednostkach. */
export interface AclSubject {
  kind: 'human' | 'agent';
  personId: string;
  teamIds: string[];
  orgUnitIds: string[];
}

const satisfies = (have: Permission, need: Permission): boolean => have === need || (have === 'write' && need === 'read');

function matches(e: AclEntry, s: AclSubject): boolean {
  switch (e.subjectType) {
    case 'person': return s.kind === 'human' && e.subjectId === s.personId;
    case 'agent': return s.kind === 'agent' && e.subjectId === s.personId;
    case 'team': return s.teamIds.includes(e.subjectId);
    case 'org_unit': return s.orgUnitIds.includes(e.subjectId);
  }
}

/** Referencyjna ocena w pamieci; write implikuje read. Pusta lista = brak dostepu. */
export function isAllowed(entries: readonly AclEntry[], subject: AclSubject, need: Permission): boolean {
  return entries.some((e) => satisfies(e.permission, need) && matches(e, subject));
}

export interface AclPredicate {
  text: string;
  values: unknown[];
}

/**
 * Fragment SQL do WHERE; `base` to numer pierwszego parametru ($base..$base+4).
 * Dokumenty: dodatkowo wlasciciel zawsze ma dostep. Alias tabeli glownej: `d` (documents) lub `a` (kb_articles).
 */
export function aclPredicate(resource: 'document' | 'kb', subject: AclSubject, need: Permission, base: number): AclPredicate {
  const table = resource === 'document' ? 'document_acl' : 'kb_acl';
  const fk = resource === 'document' ? 'x.document_id = d.id' : 'x.article_id = a.id';
  const p = (n: number): string => `$${base + n}`;
  const exists =
    `EXISTS (SELECT 1 FROM ${table} x WHERE ${fk} AND x.permission = ANY(${p(4)}::text[]) AND (` +
    `(x.subject_type = ${p(0)}::text AND x.subject_id = ${p(1)}::uuid)` +
    ` OR (x.subject_type = 'team' AND x.subject_id = ANY(${p(2)}::uuid[]))` +
    ` OR (x.subject_type = 'org_unit' AND x.subject_id = ANY(${p(3)}::uuid[]))))`;
  const text = resource === 'document' ? `(d.owner_person_id = ${p(1)}::uuid OR ${exists})` : exists;
  return {
    text,
    values: [
      subject.kind === 'agent' ? 'agent' : 'person',
      subject.personId,
      subject.teamIds,
      subject.orgUnitIds,
      need === 'write' ? ['write'] : ['read', 'write'],
    ],
  };
}
