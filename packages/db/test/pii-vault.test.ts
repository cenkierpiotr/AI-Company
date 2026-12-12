import type { SubjectKeyRecord } from '@acos/crypto';
import { describe, expect, it } from 'vitest';
import { PgShredLogSink, PgSubjectKeyRepo } from '../src/repos/pii-vault.js';

type Call = { text: string; values: unknown[] };

// Fałszywy klient postgres: tagged template zapisuje zapytania, zwraca zadane wiersze.
function fakeSql(rows: unknown[] = []) {
  const calls: Call[] = [];
  const tag = (strings: TemplateStringsArray, ...values: unknown[]) => {
    calls.push({ text: strings.join('?').replace(/\s+/g, ' ').trim(), values });
    return Promise.resolve(rows);
  };
  const sql = Object.assign(tag, {
    begin: async (fn: (tx: typeof tag) => Promise<unknown>) => fn(tag),
  });
  return { sql: sql as never, calls };
}

const rec: SubjectKeyRecord = {
  subjectId: 's1',
  keyId: 'k1',
  kekId: 'kek-1',
  wrappedKey: Buffer.from('w'),
  destroyedAt: null,
};

describe('PgSubjectKeyRepo (fake sql)', () => {
  it('get mapuje wiersz na rekord, brak wiersza to undefined', async () => {
    const row = { subject_id: 's1', key_id: 'k1', kek_id: 'kek-1', wrapped_key: Buffer.from('w'), destroyed_at: null };
    expect(await new PgSubjectKeyRepo(fakeSql([row]).sql).get('s1')).toEqual(rec);
    expect(await new PgSubjectKeyRepo(fakeSql([]).sql).get('s1')).toBeUndefined();
  });
  it('put rejestruje podmiot w data_subjects, potem klucz, w jednej transakcji', async () => {
    const f = fakeSql();
    await new PgSubjectKeyRepo(f.sql).put(rec);
    expect(f.calls).toHaveLength(2);
    expect(f.calls[0]!.text).toContain('INSERT INTO data_subjects');
    expect(f.calls[0]!.text).toContain('ON CONFLICT DO NOTHING');
    expect(f.calls[1]!.text).toContain('INSERT INTO subject_keys');
  });
  it('update zeruje klucz przy zniszczeniu', async () => {
    const f = fakeSql();
    const d = new Date();
    await new PgSubjectKeyRepo(f.sql).update({ ...rec, wrappedKey: null, destroyedAt: d });
    expect(f.calls[0]!.text).toContain('UPDATE subject_keys');
    expect(f.calls[0]!.values).toEqual(['kek-1', null, d, 's1']);
  });
  it('list zwraca zmapowane rekordy', async () => {
    const row = { subject_id: 's1', key_id: 'k1', kek_id: 'kek-1', wrapped_key: null, destroyed_at: new Date(0) };
    const out = await new PgSubjectKeyRepo(fakeSql([row]).sql).list();
    expect(out[0]).toMatchObject({ subjectId: 's1', wrappedKey: null });
  });
  it('shred log jest idempotentny (ON CONFLICT DO NOTHING)', async () => {
    const f = fakeSql();
    await new PgShredLogSink(f.sql).record({ subjectId: 's1', keyId: 'k1', destroyedAt: new Date() });
    expect(f.calls[0]!.text).toContain('ON CONFLICT (subject_id, key_id) DO NOTHING');
  });
});
