import Fastify from 'fastify';
import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { InMemoryAddressBookRepo, registerAddressBookRoutes } from '../../src/address-book/index.js';
import { createDefaultChannelRegistry } from '../../src/channels/default-registry.js';
import { FakeAuditSink } from '../../src/safety/fake-audit-sink.js';

type Role = 'viewer' | 'approver' | 'compliance' | 'admin';

// Fake vault w pamieci: id -> wartosc (odpowiednik pii_vault)
function fakeVault() {
  const store = new Map<string, string>();
  return {
    write: async (_s: string, _f: string, v: string) => {
      const id = randomUUID();
      store.set(id, v);
      return { id };
    },
    read: async (id: string) => {
      const v = store.get(id);
      if (v === undefined) throw new Error('brak');
      return v;
    },
  };
}

function build(role: Role | undefined, channels: { has(code: string): boolean } = createDefaultChannelRegistry()) {
  const audit = new FakeAuditSink();
  const vault = fakeVault();
  const repo = new InMemoryAddressBookRepo(vault);
  const app = Fastify();
  registerAddressBookRoutes(app, {
    repo,
    pii: vault,
    channels,
    audit,
    authenticate: async () => (role ? { id: 'bbbbbbbb-bbbb-4bbb-8bbb-0000000000ad', role } : undefined),
  });
  return { app, audit, repo };
}

const NEW = { kind: 'human', first_name: 'Anna', last_name: 'Testowa', email: 'anna@firma.example', phone: '+48500100200', job_title: 'Ksiegowa', department: 'Finanse' };

async function seeded(role: Role) {
  const b = build(role);
  await b.repo.create({ kind: 'human', firstName: 'Anna', lastName: 'Testowa', email: 'anna@firma.example', phone: '+48500100200', department: 'Finanse' });
  await b.repo.create({ kind: 'human', firstName: 'Zarzad', lastName: 'Tajny', minRole: 'admin' });
  return b;
}

describe('trasy ksiazki adresowej', () => {
  it('401 bez sesji, 403 dla viewera (brak kontaktow w API)', async () => {
    expect((await build(undefined).app.inject({ method: 'GET', url: '/api/v1/address-book' })).statusCode).toBe(401);
    const v = await seeded('viewer');
    const r = await v.app.inject({ method: 'GET', url: '/api/v1/address-book' });
    expect(r.statusCode).toBe(403);
    expect(r.body).not.toContain('Anna');
  });
  it('approver widzi imie i nazwisko, ale nie mail ani telefon; min_role ukrywa kontakt', async () => {
    const { app } = await seeded('approver');
    const r = await app.inject({ method: 'GET', url: '/api/v1/address-book' });
    expect(r.statusCode).toBe(200);
    const list = r.json().contacts as { first_name: string; email: string | null; phone: string | null }[];
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({ first_name: 'Anna', email: null, phone: null });
    expect(r.body).not.toContain('anna@firma.example');
    expect(r.body).not.toContain('Tajny');
  });
  it('compliance widzi mail i telefon (audyt pii_read), admin widzi tez kontakt min_role=admin', async () => {
    const c = await seeded('compliance');
    const r = await c.app.inject({ method: 'GET', url: '/api/v1/address-book' });
    expect(r.json().contacts[0]).toMatchObject({ email: 'anna@firma.example', phone: '+48500100200' });
    expect(c.audit.entries.map((e) => e.action)).toContain('address_book.pii_read');
    const a = await seeded('admin');
    expect((await a.app.inject({ method: 'GET', url: '/api/v1/address-book' })).json().contacts).toHaveLength(2);
  });
  it('szczegoly: 404 dla niewidocznego i nieistniejacego, 200 dla widocznego', async () => {
    const { app, repo } = await seeded('approver');
    const all = await repo.list({});
    const hidden = all.find((x) => x.minRole === 'admin')!;
    const shown = all.find((x) => x.minRole === 'approver')!;
    expect((await app.inject({ method: 'GET', url: `/api/v1/address-book/${hidden.id}` })).statusCode).toBe(404);
    expect((await app.inject({ method: 'GET', url: `/api/v1/address-book/${randomUUID()}` })).statusCode).toBe(404);
    const ok = await app.inject({ method: 'GET', url: `/api/v1/address-book/${shown.id}` });
    expect(ok.statusCode).toBe(200);
    expect(ok.json().last_name).toBe('Testowa');
  });
  it('zapis tylko admin: POST/PATCH/DELETE, audyt bez PII, filtry', async () => {
    expect((await build('approver').app.inject({ method: 'POST', url: '/api/v1/address-book', payload: NEW })).statusCode).toBe(403);
    const { app, audit } = build('admin');
    const c = await app.inject({ method: 'POST', url: '/api/v1/address-book', payload: NEW });
    expect(c.statusCode).toBe(201);
    const id = c.json().id as string;
    const p = await app.inject({ method: 'PATCH', url: `/api/v1/address-book/${id}`, payload: { job_title: 'Glowna ksiegowa', phone: null } });
    expect(p.json()).toMatchObject({ job_title: 'Glowna ksiegowa', phone: null, email: 'anna@firma.example' });
    expect((await app.inject({ method: 'GET', url: '/api/v1/address-book?department=Dzial' })).json().contacts).toHaveLength(0);
    expect((await app.inject({ method: 'DELETE', url: `/api/v1/address-book/${id}` })).statusCode).toBe(200);
    expect((await app.inject({ method: 'GET', url: '/api/v1/address-book' })).json().contacts).toHaveLength(0);
    expect(audit.entries.map((e) => e.action)).toEqual(expect.arrayContaining(['address_book.created', 'address_book.updated', 'address_book.archived']));
    expect(JSON.stringify(audit.entries)).not.toContain('anna@firma.example');
  });
  it('walidacja: pusty body, nieznane pole, agent bez agent_id', async () => {
    const { app } = build('admin');
    for (const payload of [{}, { ...NEW, extra: 1 }, { ...NEW, kind: 'agent' }]) {
      expect((await app.inject({ method: 'POST', url: '/api/v1/address-book', payload })).statusCode).toBe(400);
    }
  });
  it('kanaly, profil i styl: zapis agenta, odczyt, walidacja i patch', async () => {
    const { app } = build('admin');
    const agent = { kind: 'agent', agent_id: randomUUID(), first_name: 'Ala', last_name: 'Bot', channels: ['email', 'chat'], preferred_channel: 'chat', personality_profile: 'Rzeczowa', communication_style: 'Krotkie zdania' };
    const c = await app.inject({ method: 'POST', url: '/api/v1/address-book', payload: agent });
    expect(c.statusCode).toBe(201);
    expect(c.json()).toMatchObject({ channels: ['email', 'chat'], preferred_channel: 'chat', personality_profile: 'Rzeczowa', communication_style: 'Krotkie zdania' });
    const id = c.json().id as string;
    const bad = [
      { ...agent, channels: ['fax'] },
      { ...agent, channels: ['email', 'email'] },
      { ...agent, preferred_channel: 'sms' },
      { ...NEW, personality_profile: 'x' },
      { ...NEW, communication_style: 'x' },
    ];
    for (const payload of bad) expect((await app.inject({ method: 'POST', url: '/api/v1/address-book', payload })).statusCode).toBe(400);
    expect((await app.inject({ method: 'PATCH', url: `/api/v1/address-book/${id}`, payload: { preferred_channel: 'phone' } })).statusCode).toBe(400);
    const ok = await app.inject({ method: 'PATCH', url: `/api/v1/address-book/${id}`, payload: { channels: ['sms', 'chat'], communication_style: null } });
    expect(ok.json()).toMatchObject({ channels: ['sms', 'chat'], preferred_channel: 'chat', communication_style: null });
    const h = await app.inject({ method: 'POST', url: '/api/v1/address-book', payload: NEW });
    expect(h.json()).toMatchObject({ channels: [], preferred_channel: null });
    const hp = await app.inject({ method: 'PATCH', url: `/api/v1/address-book/${h.json().id}`, payload: { personality_profile: 'x' } });
    expect(hp.statusCode).toBe(400);
  });
});
