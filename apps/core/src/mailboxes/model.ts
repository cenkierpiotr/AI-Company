// OIC-T05: model skrzynek grupowych i funkcyjnych oraz czysta logika dostepu.
// Osoby wylacznie po id (PII w pii_vault); adres skrzynki to kod techniczny.

export type MailboxKind = 'group' | 'functional';
export type MailboxStatus = 'active' | 'archived';
export type MailboxAccess = 'read' | 'write' | 'manage';
export type PersonKind = 'human' | 'agent';

export const ACCESS_ORDER: readonly MailboxAccess[] = ['read', 'write', 'manage'];

export interface MailboxRow {
  id: string;
  code: string;
  name: string;
  kind: MailboxKind;
  positionId: string | null;
  status: MailboxStatus;
}

export interface MailboxMemberRow {
  personId: string;
  kind: PersonKind;
  access: MailboxAccess;
}

export interface PersonRef {
  id: string;
  kind: PersonKind;
  positionId: string | null;
}

export const MAILBOX_CODE_RE = /^[a-z0-9][a-z0-9._-]{1,62}[a-z0-9]$/;

export function maxAccess(a: MailboxAccess | null, b: MailboxAccess | null): MailboxAccess | null {
  if (!a) return b;
  if (!b) return a;
  return ACCESS_ORDER.indexOf(a) >= ACCESS_ORDER.indexOf(b) ? a : b;
}

export function atLeast(have: MailboxAccess | null, need: MailboxAccess): boolean {
  return have !== null && ACCESS_ORDER.indexOf(have) >= ACCESS_ORDER.indexOf(need);
}

/**
 * Dostep odziedziczony z roli (skrzynka funkcyjna): osoba na stanowisku skrzynki dostaje poziom
 * wynikajacy z uprawnien karty stanowiskowej (mailbox:manage > mailbox:write > domyslnie read).
 * Agent jest ograniczony manifestem (przeciecie uprawnien) i nigdy nie dziedziczy manage.
 */
export function inheritedAccess(
  mailbox: Pick<MailboxRow, 'kind' | 'positionId'>,
  person: PersonRef,
  perms: { permissions: readonly string[]; manifestPermissions?: readonly string[] },
): MailboxAccess | null {
  if (mailbox.kind !== 'functional' || !mailbox.positionId || person.positionId !== mailbox.positionId) return null;
  const effective =
    person.kind === 'agent' ? perms.permissions.filter((p) => (perms.manifestPermissions ?? []).includes(p)) : perms.permissions;
  if (person.kind === 'human' && effective.includes('mailbox:manage')) return 'manage';
  if (effective.includes('mailbox:write') || effective.includes('mailbox:manage')) return 'write';
  return 'read';
}

/** Skrzynka zarchiwizowana jest tylko do odczytu; agent ma sufit write (publikuje wylacznie intent.*). */
export function capAccess(access: MailboxAccess | null, mailbox: Pick<MailboxRow, 'status'>, kind: PersonKind): MailboxAccess | null {
  if (!access) return null;
  if (mailbox.status === 'archived') return 'read';
  if (kind === 'agent' && access === 'manage') return 'write';
  return access;
}
