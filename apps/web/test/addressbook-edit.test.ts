import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  buildContactPayload,
  buildMailboxPayload,
  buildMemberPayload,
  buildQueuePayload,
} from '../src/features/addressbook/model.js';
import { ContactEditForm, ArchiveContactButton } from '../src/features/addressbook/ContactForms.js';
import { MailboxesPanel, QueuesPanel } from '../src/features/addressbook/OrgPanels.js';
import { AddressBookDetail, AddressBookList, type ContactView } from '../src/components/AddressBookView.js';

const U1 = '11111111-1111-4111-8111-111111111111';
const U2 = '22222222-2222-4222-8222-222222222222';

const contact: ContactView = {
  id: U1,
  kind: 'human',
  first_name: 'Anna',
  last_name: 'Testowa',
  email: 'a@firma.example',
  phone: null,
  photo_ref: U2,
  job_title: 'Księgowa',
  department: 'Finanse',
  min_role: 'approver',
  archived: false,
};

const base = { kind: 'human', agent_id: '', first_name: ' Anna ', last_name: 'Testowa', email: '', phone: '', photo_ref: '', job_title: '', department: '', min_role: 'approver' };
const sla0 = { sla_low: '', sla_normal: '', sla_high: '', sla_urgent: '' };

describe('buildContactPayload', () => {
  it('przycina, puste zamienia na null', () => {
    const p = buildContactPayload(base);
    expect(p).toMatchObject({ kind: 'human', first_name: 'Anna', last_name: 'Testowa', email: null, phone: null, photo_ref: null, job_title: null, department: null, min_role: 'approver' });
    expect('agent_id' in p).toBe(false);
  });
  it('kanaly kontaktu i kanal preferowany', () => {
    expect(buildContactPayload(base)).toMatchObject({ channels: [], preferred_channel: null });
    expect(buildContactPayload({ ...base, channel_email: 'on', channel_chat: 'on', preferred_channel: 'chat' })).toMatchObject({ channels: ['email', 'chat'], preferred_channel: 'chat' });
    expect(() => buildContactPayload({ ...base, channel_email: 'on', preferred_channel: 'sms' })).toThrow(/preferowan/i);
    expect(() => buildContactPayload({ ...base, preferred_channel: 'fax' })).toThrow(/kana/i);
  });
  it('profil i styl tylko dla agenta', () => {
    expect(() => buildContactPayload({ ...base, personality_profile: 'x' })).toThrow(/agent/i);
    expect(buildContactPayload({ ...base, kind: 'agent', agent_id: U1, personality_profile: ' Rzeczowa ', communication_style: 'Krotko' })).toMatchObject({ personality_profile: 'Rzeczowa', communication_style: 'Krotko' });
  });
  it('wymaga imienia i nazwiska', () => {
    expect(() => buildContactPayload({ ...base, first_name: ' ' })).toThrow(/imi/i);
    expect(() => buildContactPayload({ ...base, last_name: '' })).toThrow(/nazwisk/i);
  });
  it('kontrola adresu mail i referencji zdjecia', () => {
    expect(() => buildContactPayload({ ...base, email: 'zly' })).toThrow(/e-mail/i);
    expect(() => buildContactPayload({ ...base, photo_ref: 'abc' })).toThrow(/zdj/i);
    expect(buildContactPayload({ ...base, photo_ref: U2, email: 'x@y.pl' })).toMatchObject({ photo_ref: U2, email: 'x@y.pl' });
  });
  it('agent wymaga agent_id (uuid)', () => {
    expect(() => buildContactPayload({ ...base, kind: 'agent' })).toThrow(/agent/i);
    expect(buildContactPayload({ ...base, kind: 'agent', agent_id: U1 })).toMatchObject({ kind: 'agent', agent_id: U1 });
  });
  it('tryb edycji pomija kind i agent_id', () => {
    const p = buildContactPayload({ ...base, kind: 'agent', agent_id: U1 }, 'update');
    expect('kind' in p).toBe(false);
    expect('agent_id' in p).toBe(false);
  });
  it('odrzuca nieznana rola', () => {
    expect(() => buildContactPayload({ ...base, min_role: 'viewer' })).toThrow(/rol/i);
  });
});

describe('payloady skrzynek i kolejek', () => {
  it('skrzynka: kod techniczny, nazwa, rodzaj', () => {
    expect(buildMailboxPayload({ code: 'faktury.pl', name: ' Faktury ', kind: 'group', position_id: '' })).toEqual({ code: 'faktury.pl', name: 'Faktury', kind: 'group', position_id: null });
    expect(() => buildMailboxPayload({ code: 'Zly Kod', name: 'x', kind: 'group', position_id: '' })).toThrow(/kod/i);
    expect(() => buildMailboxPayload({ code: 'ok-kod', name: '', kind: 'group', position_id: '' })).toThrow(/nazw/i);
    expect(() => buildMailboxPayload({ code: 'ok-kod', name: 'x', kind: 'inny', position_id: '' })).toThrow(/rodzaj/i);
    expect(() => buildMailboxPayload({ code: 'ok-kod', name: 'x', kind: 'functional', position_id: 'nie-uuid' })).toThrow(/stanowisk/i);
  });
  it('czlonek skrzynki', () => {
    expect(buildMemberPayload({ person_id: U1, access: 'write' })).toEqual({ person_id: U1, access: 'write' });
    expect(() => buildMemberPayload({ person_id: 'x', access: 'read' })).toThrow(/osob/i);
    expect(() => buildMemberPayload({ person_id: U1, access: 'root' })).toThrow(/dost/i);
  });
  it('kolejka: tylko podane SLA, dodatnie calkowite', () => {
    expect(buildQueuePayload({ name: 'Faktury', mailbox_id: U1, ...sla0, sla_normal: '60', sla_urgent: '15' })).toEqual({ name: 'Faktury', mailbox_id: U1, sla_minutes: { normal: 60, urgent: 15 } });
    expect(() => buildQueuePayload({ name: 'F', mailbox_id: U1, ...sla0, sla_low: '-1' })).toThrow(/sla/i);
    expect(() => buildQueuePayload({ name: 'F', mailbox_id: U1, ...sla0, sla_low: '1.5' })).toThrow(/sla/i);
    expect(() => buildQueuePayload({ name: '', mailbox_id: U1, ...sla0 })).toThrow(/nazw/i);
    expect(() => buildQueuePayload({ name: 'F', mailbox_id: 'x', ...sla0 })).toThrow(/skrzynk/i);
  });
});

describe('formularze kontaktu', () => {
  it('tworzenie: etykiety, rodzaj, rola, przycisk', () => {
    const html = renderToStaticMarkup(createElement(ContactEditForm, {}));
    expect(html).toMatch(/<label[^>]*for="ab-first-name"/);
    expect(html).toMatch(/<input[^>]*name="photo_ref"/);
    expect(html).toContain('Dodaj kontakt');
    expect(html).toContain('skrzynka');
  });
  it('edycja: wartosci wstepne, bez wyboru rodzaju', () => {
    const html = renderToStaticMarkup(createElement(ContactEditForm, { contact }));
    expect(html).toContain('value="Anna"');
    expect(html).toContain(`value="${U2}"`);
    expect(html).toContain('Zapisz zmiany');
    expect(html).not.toContain('name="kind"');
  });
  it('archiwizacja', () => {
    expect(renderToStaticMarkup(createElement(ArchiveContactButton, { id: U1 }))).toContain('Archiwizuj');
  });
});

describe('widoki z edycja', () => {
  it('lista: formularz tylko dla admina', () => {
    expect(renderToStaticMarkup(createElement(AddressBookList, { contacts: [contact] }))).not.toContain('Dodaj kontakt');
    expect(renderToStaticMarkup(createElement(AddressBookList, { contacts: [contact], canEdit: true }))).toContain('Dodaj kontakt');
  });
  it('szczegoly: edycja tylko dla admina, referencja zdjecia widoczna', () => {
    const ro = renderToStaticMarkup(createElement(AddressBookDetail, { contact }));
    expect(ro).not.toContain('Zapisz zmiany');
    expect(ro).toContain(U2);
    const rw = renderToStaticMarkup(createElement(AddressBookDetail, { contact, canEdit: true }));
    expect(rw).toContain('Zapisz zmiany');
    expect(rw).toContain('Archiwizuj');
  });
  it('skrzynki: lista, czlonkowie, formularze tylko dla admina', () => {
    const mb = { id: U1, code: 'faktury', name: 'Faktury', kind: 'group' as const, position_id: null, status: 'active' as const, members: [{ person_id: U2, kind: 'human' as const, access: 'write' as const }] };
    const ro = renderToStaticMarkup(createElement(MailboxesPanel, { mailboxes: [mb] }));
    expect(ro).toContain('faktury');
    expect(ro).toContain('Osoba 22222222');
    expect(ro).not.toContain('Utwórz skrzynkę');
    const rw = renderToStaticMarkup(createElement(MailboxesPanel, { mailboxes: [mb], canEdit: true }));
    expect(rw).toContain('Utwórz skrzynkę');
    expect(rw).toContain('Dodaj członka');
    expect(rw).toContain('Archiwizuj');
    expect(renderToStaticMarkup(createElement(MailboxesPanel, { mailboxes: [] }))).toContain('Brak skrzynek');
    expect(renderToStaticMarkup(createElement(MailboxesPanel, { mailboxes: [], error: 'Awaria' }))).toContain('Awaria');
  });
  it('kolejki: lista z SLA, formularz tylko dla admina', () => {
    const mb = { id: U1, code: 'faktury', name: 'Faktury', kind: 'group' as const, position_id: null, status: 'active' as const, members: [] };
    const q = { id: U2, name: 'Kolejka faktur', mailbox_id: U1, archived: false, sla_minutes: { low: 480, normal: 240, high: 60, urgent: 15 } };
    const ro = renderToStaticMarkup(createElement(QueuesPanel, { queues: [q], mailboxes: [mb] }));
    expect(ro).toContain('Kolejka faktur');
    expect(ro).toContain('faktury');
    expect(ro).not.toContain('Utwórz kolejkę');
    expect(renderToStaticMarkup(createElement(QueuesPanel, { queues: [q], mailboxes: [mb], canEdit: true }))).toContain('Utwórz kolejkę');
    expect(renderToStaticMarkup(createElement(QueuesPanel, { queues: [], mailboxes: [] }))).toContain('Brak kolejek');
  });
});

describe('wywolania API', () => {
  afterEach(() => vi.unstubAllGlobals());
  it('endpointy i metody', async () => {
    const { addressBookApi, mailboxApi, queueApi } = await import('../src/api/address-book.js');
    const calls: Array<[string, string]> = [];
    vi.stubGlobal('fetch', async (url: string, init: { method?: string }) => {
      calls.push([init.method ?? 'GET', url]);
      return new Response(JSON.stringify({ csrf_token: 'x' }), { status: 200, headers: { 'content-type': 'application/json' } });
    });
    await addressBookApi.create({ kind: 'human', first_name: 'A', last_name: 'B' });
    await addressBookApi.update(U1, { job_title: 'X' });
    await addressBookApi.archive(U1);
    await mailboxApi.create({ code: 'abc', name: 'A', kind: 'group', position_id: null });
    await mailboxApi.assign(U1, { person_id: U2, access: 'read' });
    await mailboxApi.unassign(U1, U2);
    await mailboxApi.archive(U1);
    await queueApi.create({ name: 'Q', mailbox_id: U1, sla_minutes: {} });
    const sig = calls.filter(([, u]) => !u.includes('auth/me')).map(([m, u]) => `${m} ${u}`);
    expect(sig).toEqual([
      'POST /api/v1/address-book',
      `PATCH /api/v1/address-book/${U1}`,
      `DELETE /api/v1/address-book/${U1}`,
      'POST /api/v1/mailboxes',
      `POST /api/v1/mailboxes/${U1}/members`,
      `DELETE /api/v1/mailboxes/${U1}/members/${U2}`,
      `POST /api/v1/mailboxes/${U1}/archive`,
      'POST /api/v1/dept-queues',
    ]);
  });
});
