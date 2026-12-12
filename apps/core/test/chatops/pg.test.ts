import { describe, expect, it } from 'vitest';
import { PgCodeStore, PgCredentialStore, PgSubscriptionStore, VapidPushSender, type WebPushClient } from '../../src/chatops/index.js';
import type { Queryable } from '../../src/safety/counter-store.js';

function fake(rows: Record<string, unknown>[] = []) {
  const calls: { text: string; params?: unknown[] }[] = [];
  const db: Queryable = {
    query: async (text, params) => {
      calls.push({ text, ...(params ? { params } : {}) });
      return { rows };
    },
  };
  return { db, calls };
}

describe('PgCodeStore', () => {
  it('markUsed jest atomowe (WHERE used_at IS NULL) i zwraca czy spalilo', async () => {
    const a = fake([{ code_hash: 'h' }]);
    expect(await new PgCodeStore(a.db).markUsed('h', new Date())).toBe(true);
    expect(a.calls[0]!.text).toMatch(/used_at IS NULL/);
    expect(await new PgCodeStore(fake([]).db).markUsed('h', new Date())).toBe(false);
  });
  it('get mapuje wiersz, brak wiersza to null', async () => {
    const at = new Date('2026-12-01T08:00:00Z');
    const r = await new PgCodeStore(
      fake([{ code_hash: 'h', inbox_item_id: 'i', payload_hash: 'p', expires_at: at, used_at: null }]).db,
    ).get('h');
    expect(r).toEqual({ codeHash: 'h', inboxItemId: 'i', payloadHash: 'p', expiresAt: at, usedAt: null });
    expect(await new PgCodeStore(fake([]).db).get('x')).toBeNull();
  });
});

describe('PgSubscriptionStore', () => {
  it('add jest upsertem po endpoint, listFor mapuje klucze', async () => {
    const a = fake([{ person_id: 'p', endpoint: 'https://e', keys: { p256dh: 'k', auth: 'a' } }]);
    const s = new PgSubscriptionStore(a.db);
    await s.add({ personId: 'p', endpoint: 'https://e', keys: { p256dh: 'k', auth: 'a' } });
    expect(a.calls[0]!.text).toMatch(/ON CONFLICT \(endpoint\)/);
    expect(await s.listFor('p')).toEqual([{ personId: 'p', endpoint: 'https://e', keys: { p256dh: 'k', auth: 'a' } }]);
    await s.remove('https://e');
    expect(a.calls[2]!.text).toMatch(/DELETE FROM push_subscriptions/);
  });
});

describe('PgCredentialStore', () => {
  it('setCounter podbija tylko do przodu', async () => {
    const a = fake([{ credential_id: 'c' }]);
    expect(await new PgCredentialStore(a.db).setCounter('c', 5)).toBe(true);
    expect(a.calls[0]!.text).toMatch(/counter < \$2/);
    expect(await new PgCredentialStore(fake([]).db).setCounter('c', 5)).toBe(false);
  });
  it('get zwraca klucz jako Uint8Array', async () => {
    const r = await new PgCredentialStore(
      fake([{ person_id: 'p', credential_id: 'c', public_key: Buffer.from([1, 2]), counter: '3', transports: ['usb'] }]).db,
    ).get('c');
    expect(r).toMatchObject({ credentialId: 'c', counter: 3, transports: ['usb'] });
    expect([...r!.publicKey]).toEqual([1, 2]);
  });
});

describe('VapidPushSender', () => {
  const sub = { personId: 'p', endpoint: 'https://e', keys: { p256dh: 'k', auth: 'a' } };
  const cfg = { subject: 'mailto:ops@example.test', publicKey: 'pub', privateKey: 'priv' };
  const client = (err?: unknown): WebPushClient => ({
    setVapidDetails: () => undefined,
    sendNotification: async () => {
      if (err) throw err;
      return {};
    },
  });
  it('ok, 410/404 to gone, inny blad jest rzucany', async () => {
    expect(await new VapidPushSender(client(), cfg).send(sub, '{}')).toBe('ok');
    expect(await new VapidPushSender(client({ statusCode: 410 }), cfg).send(sub, '{}')).toBe('gone');
    expect(await new VapidPushSender(client({ statusCode: 404 }), cfg).send(sub, '{}')).toBe('gone');
    await expect(new VapidPushSender(client({ statusCode: 500 }), cfg).send(sub, '{}')).rejects.toBeDefined();
  });
  it('wymaga kluczy', () => {
    expect(() => new VapidPushSender(client(), { ...cfg, privateKey: '' })).toThrow();
  });
});
