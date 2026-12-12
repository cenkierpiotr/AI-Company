import { describe, expect, it } from 'vitest';
import { makeStack } from './helpers.js';

describe('crypto-shredding blobow', () => {
  it('blob osoby w magazynie jest szyfrogramem, nie jawnym tekstem', async () => {
    const { store, inner } = await makeStack();
    const plain = Buffer.from('PESEL 44051401359 Jan Kowalski');
    await store.put('pii/1', plain, { subjectId: 's-1' });
    const raw = await inner.get('pii/1');
    expect(raw.includes(Buffer.from('Kowalski'))).toBe(false);
    expect((await store.get('pii/1')).equals(plain)).toBe(true);
  });

  it('blob bez subjectId tez jest szyfrowany (DEK per blob)', async () => {
    const { store, inner } = await makeStack();
    await store.put('pub/1', Buffer.from('regulamin firmy'), {});
    expect((await inner.get('pub/1')).includes(Buffer.from('regulamin'))).toBe(false);
    expect((await store.get('pub/1')).toString()).toBe('regulamin firmy');
  });

  it('po shred(subjectId) blob jest nieodczytywalny, a wiersz zostaje z flaga shredded', async () => {
    const { store, keys } = await makeStack();
    await store.put('pii/1', Buffer.from('dane'), { subjectId: 's-1' });
    await store.put('pii/2', Buffer.from('inne dane'), { subjectId: 's-2' });
    expect((await store.head('pii/1'))?.shredded).toBe(false);
    await keys.shred('s-1');
    await expect(store.get('pii/1')).rejects.toMatchObject({ code: 'SUBJECT_SHREDDED' });
    const h = await store.head('pii/1');
    expect(h).toBeDefined();
    expect(h?.shredded).toBe(true);
    expect((await store.get('pii/2')).toString()).toBe('inne dane');
    expect((await store.head('pii/2'))?.shredded).toBe(false);
  });

  it('manipulacja szyfrogramem w magazynie jest wykrywana (INTEGRITY_FAILED)', async () => {
    const { store, inner } = await makeStack();
    await store.put('k', Buffer.from('tresc'), {});
    const raw = await inner.get('k');
    raw[raw.length - 1] = (raw[raw.length - 1] ?? 0) ^ 0xff;
    await inner.overwriteForTest('k', raw);
    await expect(store.get('k')).rejects.toMatchObject({ code: 'INTEGRITY_FAILED' });
  });

  it('usuniecie bloba bez PII niszczy jego DEK (nieodwracalnie)', async () => {
    const { store, keys } = await makeStack();
    await store.put('k', Buffer.from('x'), {});
    await store.delete('k');
    await expect(keys.getDek('blob:k')).rejects.toMatchObject({ code: 'SUBJECT_SHREDDED' });
  });
});
