// Czysta logika formularzy ksiazki adresowej: walidacja po stronie UI (core i tak waliduje ponownie).
// Brak logowania wartosci: imie, nazwisko, mail i telefon to PII.

export const CONTACT_KINDS = ['human', 'agent', 'mailbox'] as const;
export const CONTACT_ROLES = ['approver', 'compliance', 'admin'] as const;
export const MAILBOX_KINDS = ['group', 'functional'] as const;
export const MAILBOX_ACCESS = ['read', 'write', 'manage'] as const;

export type ContactKindValue = (typeof CONTACT_KINDS)[number];
export type ContactRoleValue = (typeof CONTACT_ROLES)[number];

export const CONTACT_CHANNEL_VALUES = ['email', 'sms', 'phone', 'chat'] as const;
export type ContactChannelValue = (typeof CONTACT_CHANNEL_VALUES)[number];

export interface ContactPayload {
  kind?: ContactKindValue;
  agent_id?: string;
  first_name: string;
  last_name: string;
  email: string | null;
  phone: string | null;
  photo_ref: string | null;
  job_title: string | null;
  department: string | null;
  min_role: ContactRoleValue;
  channels: ContactChannelValue[];
  preferred_channel: ContactChannelValue | null;
  personality_profile?: string | null;
  communication_style?: string | null;
}

export interface NewMailbox {
  code: string;
  name: string;
  kind: (typeof MAILBOX_KINDS)[number];
  position_id: string | null;
}
export interface NewMailboxMember {
  person_id: string;
  access: (typeof MAILBOX_ACCESS)[number];
}
export interface NewQueue {
  name: string;
  mailbox_id: string;
  sla_minutes: Partial<Record<'low' | 'normal' | 'high' | 'urgent', number>>;
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
// Zgodne z MAILBOX_CODE_RE w core (apps/core/src/mailboxes/model.ts).
const MAILBOX_CODE_RE = /^[a-z0-9][a-z0-9._-]{1,62}[a-z0-9]$/;

const isOneOf = <T extends string>(list: readonly T[], v: string): v is T => (list as readonly string[]).includes(v);
const orNull = (v: string): string | null => {
  const t = v.trim();
  return t ? t : null;
};

export function buildContactPayload(v: Record<string, string>, mode: 'create' | 'update' = 'create'): ContactPayload {
  const first = (v['first_name'] ?? '').trim();
  const last = (v['last_name'] ?? '').trim();
  if (!first) throw new Error('Podaj imię.');
  if (!last) throw new Error('Podaj nazwisko.');
  const email = orNull(v['email'] ?? '');
  if (email && !EMAIL_RE.test(email)) throw new Error('Niepoprawny adres e-mail.');
  const photo = orNull(v['photo_ref'] ?? '');
  if (photo && !UUID_RE.test(photo)) throw new Error('Referencja zdjęcia musi być identyfikatorem (UUID) pliku z fotostore.');
  const role = v['min_role'] ?? 'approver';
  if (!isOneOf(CONTACT_ROLES, role)) throw new Error('Niepoprawna minimalna rola.');
  const channels = CONTACT_CHANNEL_VALUES.filter((c) => (v[`channel_${c}`] ?? '') === 'on');
  const prefRaw = (v['preferred_channel'] ?? '').trim();
  let preferred: ContactChannelValue | null = null;
  if (prefRaw) {
    if (!isOneOf(CONTACT_CHANNEL_VALUES, prefRaw)) throw new Error('Niepoprawny kanał preferowany.');
    if (!channels.includes(prefRaw)) throw new Error('Kanał preferowany musi być zaznaczony na liście kanałów.');
    preferred = prefRaw;
  }
  const out: ContactPayload = {
    first_name: first,
    last_name: last,
    email,
    phone: orNull(v['phone'] ?? ''),
    photo_ref: photo,
    job_title: orNull(v['job_title'] ?? ''),
    department: orNull(v['department'] ?? ''),
    min_role: role,
    channels,
    preferred_channel: preferred,
  };
  if (mode === 'create') {
    const kind = v['kind'] ?? '';
    if (!isOneOf(CONTACT_KINDS, kind)) throw new Error('Wybierz rodzaj kontaktu.');
    out.kind = kind;
    if (kind !== 'agent' && (orNull(v['personality_profile'] ?? '') || orNull(v['communication_style'] ?? ''))) {
      throw new Error('Profil osobowościowy i styl komunikacji dotyczą tylko agentów.');
    }
    if (kind === 'agent') {
      const agent = (v['agent_id'] ?? '').trim();
      if (!UUID_RE.test(agent)) throw new Error('Dla agenta podaj identyfikator agenta (UUID).');
      out.agent_id = agent;
    }
  }
  if (mode === 'update' || out.kind === 'agent') {
    out.personality_profile = orNull(v['personality_profile'] ?? '');
    out.communication_style = orNull(v['communication_style'] ?? '');
  }
  return out;
}

export function buildMailboxPayload(v: Record<string, string>): NewMailbox {
  const code = (v['code'] ?? '').trim();
  if (!MAILBOX_CODE_RE.test(code)) throw new Error('Niepoprawny kod skrzynki (małe litery, cyfry, kropka, myślnik, 3-64 znaki).');
  const name = (v['name'] ?? '').trim();
  if (!name) throw new Error('Podaj nazwę skrzynki.');
  const kind = v['kind'] ?? '';
  if (!isOneOf(MAILBOX_KINDS, kind)) throw new Error('Wybierz rodzaj skrzynki.');
  const pos = orNull(v['position_id'] ?? '');
  if (pos && !UUID_RE.test(pos)) throw new Error('Identyfikator stanowiska musi być UUID.');
  return { code, name, kind, position_id: pos };
}

export function buildMemberPayload(v: Record<string, string>): NewMailboxMember {
  const person = (v['person_id'] ?? '').trim();
  if (!UUID_RE.test(person)) throw new Error('Identyfikator osoby musi być UUID.');
  const access = v['access'] ?? '';
  if (!isOneOf(MAILBOX_ACCESS, access)) throw new Error('Niepoprawny poziom dostępu.');
  return { person_id: person, access };
}

const SLA_KEYS = ['low', 'normal', 'high', 'urgent'] as const;

export function buildQueuePayload(v: Record<string, string>): NewQueue {
  const name = (v['name'] ?? '').trim();
  if (!name) throw new Error('Podaj nazwę kolejki.');
  const mailbox = (v['mailbox_id'] ?? '').trim();
  if (!UUID_RE.test(mailbox)) throw new Error('Wybierz skrzynkę kolejki.');
  const sla: NewQueue['sla_minutes'] = {};
  for (const k of SLA_KEYS) {
    const raw = (v[`sla_${k}`] ?? '').trim();
    if (!raw) continue;
    if (!/^\d+$/.test(raw) || Number(raw) < 1 || Number(raw) > 525_600) throw new Error(`SLA (${k}) musi być całkowitą liczbą minut od 1 do 525600.`);
    sla[k] = Number(raw);
  }
  return { name, mailbox_id: mailbox, sla_minutes: sla };
}
