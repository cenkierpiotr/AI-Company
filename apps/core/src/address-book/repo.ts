import { randomUUID } from 'node:crypto';
import { subjectIdFor } from '@acos/db';
import type { Queryable } from '../safety/counter-store.js';
import { phoneLookupHash } from './phone-lookup.js';

// OIC-T04: ksiazka adresowa. Dane osoby (imie, nazwisko, mail, telefon) wylacznie w pii_vault, tu tylko *_ref.

export type ContactKind = 'human' | 'agent' | 'mailbox';
// OIC-T12: kod kanalu pochodzi z rejestru kanalow (T08), nie ze stalej listy. Walidacja: address-book/channel-catalog.ts.
export type ContactChannel = string;
export type ContactMinRole = 'approver' | 'compliance' | 'admin';

export interface ContactRow {
  id: string;
  kind: ContactKind;
  agentId: string | null;
  subjectId: string;
  firstNameRef: string;
  lastNameRef: string;
  emailRef: string | null;
  phoneRef: string | null;
  photoRef: string | null;
  jobTitle: string | null;
  department: string | null;
  minRole: ContactMinRole;
  channels: ContactChannel[];
  preferredChannel: ContactChannel | null;
  personalityProfile: string | null;
  communicationStyle: string | null;
  archived: boolean;
}

/** Zapis PII do vaulta (PiiVaultRepo z @acos/db spelnia ten interfejs). */
export interface PiiWriter {
  write(subjectId: string, field: string, value: string): Promise<{ id: string }>;
}
export interface PiiReader {
  read(id: string): Promise<string>;
}

export interface NewContact {
  kind: ContactKind;
  agentId?: string | null;
  firstName: string;
  lastName: string;
  email?: string | null;
  phone?: string | null;
  photoRef?: string | null;
  jobTitle?: string | null;
  department?: string | null;
  minRole?: ContactMinRole;
  channels?: ContactChannel[];
  preferredChannel?: ContactChannel | null;
  personalityProfile?: string | null;
  communicationStyle?: string | null;
}

export interface ContactPatch {
  firstName?: string;
  lastName?: string;
  email?: string | null;
  phone?: string | null;
  photoRef?: string | null;
  jobTitle?: string | null;
  department?: string | null;
  minRole?: ContactMinRole;
  channels?: ContactChannel[];
  preferredChannel?: ContactChannel | null;
  personalityProfile?: string | null;
  communicationStyle?: string | null;
}

export interface ContactFilter {
  kind?: ContactKind;
  department?: string;
  includeArchived?: boolean;
}

export interface AddressBookRepo {
  list(filter: ContactFilter): Promise<ContactRow[]>;
  get(id: string): Promise<ContactRow | null>;
  create(input: NewContact): Promise<ContactRow>;
  update(id: string, patch: ContactPatch): Promise<ContactRow | null>;
  archive(id: string): Promise<boolean>;
}

const hasKey = <T extends object>(o: T, k: keyof T): boolean => Object.prototype.hasOwnProperty.call(o, k);

export class InMemoryAddressBookRepo implements AddressBookRepo {
  private readonly rows = new Map<string, ContactRow>();
  constructor(private readonly vault: PiiWriter) {}

  async list(f: ContactFilter): Promise<ContactRow[]> {
    return [...this.rows.values()]
      .filter((r) => (f.includeArchived || !r.archived) && (!f.kind || r.kind === f.kind) && (!f.department || r.department === f.department))
      .map((r) => ({ ...r }));
  }
  async get(id: string): Promise<ContactRow | null> {
    const r = this.rows.get(id);
    return r ? { ...r } : null;
  }
  async create(i: NewContact): Promise<ContactRow> {
    const id = randomUUID();
    const subjectId = subjectIdFor('address_book', id);
    const row: ContactRow = {
      id,
      kind: i.kind,
      agentId: i.agentId ?? null,
      subjectId,
      firstNameRef: (await this.vault.write(subjectId, 'first_name', i.firstName)).id,
      lastNameRef: (await this.vault.write(subjectId, 'last_name', i.lastName)).id,
      emailRef: i.email ? (await this.vault.write(subjectId, 'email', i.email)).id : null,
      phoneRef: i.phone ? (await this.vault.write(subjectId, 'phone', i.phone)).id : null,
      photoRef: i.photoRef ?? null,
      jobTitle: i.jobTitle ?? null,
      department: i.department ?? null,
      minRole: i.minRole ?? 'approver',
      channels: [...(i.channels ?? [])],
      preferredChannel: i.preferredChannel ?? null,
      personalityProfile: i.personalityProfile ?? null,
      communicationStyle: i.communicationStyle ?? null,
      archived: false,
    };
    this.rows.set(id, row);
    return { ...row };
  }
  async update(id: string, p: ContactPatch): Promise<ContactRow | null> {
    const r = this.rows.get(id);
    if (!r) return null;
    if (p.firstName !== undefined) r.firstNameRef = (await this.vault.write(r.subjectId, 'first_name', p.firstName)).id;
    if (p.lastName !== undefined) r.lastNameRef = (await this.vault.write(r.subjectId, 'last_name', p.lastName)).id;
    if (hasKey(p, 'email')) r.emailRef = p.email ? (await this.vault.write(r.subjectId, 'email', p.email)).id : null;
    if (hasKey(p, 'phone')) r.phoneRef = p.phone ? (await this.vault.write(r.subjectId, 'phone', p.phone)).id : null;
    if (hasKey(p, 'photoRef')) r.photoRef = p.photoRef ?? null;
    if (hasKey(p, 'jobTitle')) r.jobTitle = p.jobTitle ?? null;
    if (hasKey(p, 'department')) r.department = p.department ?? null;
    if (p.minRole) r.minRole = p.minRole;
    if (p.channels !== undefined) r.channels = [...p.channels];
    if (hasKey(p, 'preferredChannel')) r.preferredChannel = p.preferredChannel ?? null;
    if (hasKey(p, 'personalityProfile')) r.personalityProfile = p.personalityProfile ?? null;
    if (hasKey(p, 'communicationStyle')) r.communicationStyle = p.communicationStyle ?? null;
    return { ...r };
  }
  async archive(id: string): Promise<boolean> {
    const r = this.rows.get(id);
    if (!r || r.archived) return false;
    r.archived = true;
    return true;
  }
}

const COLS = `id, kind, agent_id, subject_id, first_name_ref, last_name_ref, email_ref, phone_ref, photo_ref,
  job_title, department, min_role, channels, preferred_channel, personality_profile, communication_style, archived_at`;

const s = (v: unknown): string | null => (v === null || v === undefined ? null : String(v));

function toRow(x: Record<string, unknown>): ContactRow {
  return {
    id: String(x['id']),
    kind: x['kind'] as ContactKind,
    agentId: s(x['agent_id']),
    subjectId: String(x['subject_id']),
    firstNameRef: String(x['first_name_ref']),
    lastNameRef: String(x['last_name_ref']),
    emailRef: s(x['email_ref']),
    phoneRef: s(x['phone_ref']),
    photoRef: s(x['photo_ref']),
    jobTitle: s(x['job_title']),
    department: s(x['department']),
    minRole: x['min_role'] as ContactMinRole,
    channels: ((x['channels'] as string[] | null) ?? []) as ContactChannel[],
    preferredChannel: s(x['preferred_channel']) as ContactChannel | null,
    personalityProfile: s(x['personality_profile']),
    communicationStyle: s(x['communication_style']),
    archived: x['archived_at'] !== null && x['archived_at'] !== undefined,
  };
}

export class PgAddressBookRepo implements AddressBookRepo {
  constructor(
    private readonly db: Queryable,
    private readonly vault: PiiWriter,
  ) {}

  async list(f: ContactFilter): Promise<ContactRow[]> {
    const r = await this.db.query(
      `SELECT ${COLS} FROM address_book_contacts
        WHERE ($1::text IS NULL OR kind = $1) AND ($2::text IS NULL OR department = $2)
          AND ($3::boolean OR archived_at IS NULL)
        ORDER BY created_at, id`,
      [f.kind ?? null, f.department ?? null, f.includeArchived === true],
    );
    return r.rows.map(toRow);
  }

  async get(id: string): Promise<ContactRow | null> {
    const r = await this.db.query(`SELECT ${COLS} FROM address_book_contacts WHERE id = $1::uuid`, [id]);
    return r.rows[0] ? toRow(r.rows[0]) : null;
  }

  async create(i: NewContact): Promise<ContactRow> {
    const id = randomUUID();
    const subjectId = subjectIdFor('address_book', id);
    await this.db.query(`INSERT INTO data_subjects (id) VALUES ($1::uuid) ON CONFLICT DO NOTHING`, [subjectId]);
    const first = await this.vault.write(subjectId, 'first_name', i.firstName);
    const last = await this.vault.write(subjectId, 'last_name', i.lastName);
    const mail = i.email ? await this.vault.write(subjectId, 'email', i.email) : null;
    const phone = i.phone ? await this.vault.write(subjectId, 'phone', i.phone) : null;
    const r = await this.db.query(
      `INSERT INTO address_book_contacts
         (id, kind, agent_id, subject_id, first_name_ref, last_name_ref, email_ref, phone_ref, photo_ref, job_title, department, min_role,
          channels, preferred_channel, personality_profile, communication_style, phone_lookup)
       VALUES ($1::uuid, $2, $3::uuid, $4::uuid, $5::uuid, $6::uuid, $7::uuid, $8::uuid, $9::uuid, $10, $11, $12, $13::text[], $14, $15, $16, $17::bytea)
       RETURNING ${COLS}`,
      [id, i.kind, i.agentId ?? null, subjectId, first.id, last.id, mail?.id ?? null, phone?.id ?? null, i.photoRef ?? null, i.jobTitle ?? null, i.department ?? null, i.minRole ?? 'approver', i.channels ?? [], i.preferredChannel ?? null, i.personalityProfile ?? null, i.communicationStyle ?? null, i.phone ? phoneLookupHash(i.phone) : null],
    );
    return toRow(r.rows[0]!);
  }

  async update(id: string, p: ContactPatch): Promise<ContactRow | null> {
    const cur = await this.get(id);
    if (!cur) return null;
    const first = p.firstName !== undefined ? (await this.vault.write(cur.subjectId, 'first_name', p.firstName)).id : cur.firstNameRef;
    const last = p.lastName !== undefined ? (await this.vault.write(cur.subjectId, 'last_name', p.lastName)).id : cur.lastNameRef;
    const mail = hasKey(p, 'email') ? (p.email ? (await this.vault.write(cur.subjectId, 'email', p.email)).id : null) : cur.emailRef;
    const phone = hasKey(p, 'phone') ? (p.phone ? (await this.vault.write(cur.subjectId, 'phone', p.phone)).id : null) : cur.phoneRef;
    const r = await this.db.query(
      `UPDATE address_book_contacts SET first_name_ref = $2::uuid, last_name_ref = $3::uuid, email_ref = $4::uuid, phone_ref = $5::uuid,
         photo_ref = $6::uuid, job_title = $7, department = $8, min_role = $9,
         channels = $10::text[], preferred_channel = $11, personality_profile = $12, communication_style = $13,
         phone_lookup = CASE WHEN $14::boolean THEN $15::bytea ELSE phone_lookup END
       WHERE id = $1::uuid RETURNING ${COLS}`,
      [
        id,
        first,
        last,
        mail,
        phone,
        hasKey(p, 'photoRef') ? (p.photoRef ?? null) : cur.photoRef,
        hasKey(p, 'jobTitle') ? (p.jobTitle ?? null) : cur.jobTitle,
        hasKey(p, 'department') ? (p.department ?? null) : cur.department,
        p.minRole ?? cur.minRole,
        p.channels ?? cur.channels,
        hasKey(p, 'preferredChannel') ? (p.preferredChannel ?? null) : cur.preferredChannel,
        hasKey(p, 'personalityProfile') ? (p.personalityProfile ?? null) : cur.personalityProfile,
        hasKey(p, 'communicationStyle') ? (p.communicationStyle ?? null) : cur.communicationStyle,
        hasKey(p, 'phone'),
        hasKey(p, 'phone') && p.phone ? phoneLookupHash(p.phone) : null,
      ],
    );
    return r.rows[0] ? toRow(r.rows[0]) : null;
  }

  async archive(id: string): Promise<boolean> {
    const r = await this.db.query(`UPDATE address_book_contacts SET archived_at = now() WHERE id = $1::uuid AND archived_at IS NULL RETURNING id`, [id]);
    return r.rows.length > 0;
  }
}
