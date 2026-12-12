// Wymaga Postgresa (ACOS_TEST_DATABASE_URL, kontener postgres-test). Nie uruchamiane bez Dockera.
import { randomUUID } from 'node:crypto';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PgLedgerStore } from '../../src/ledger/store.js';
import type { Entry } from '../../src/ledger/types.js';
import { createTestDb, type TestDb } from '../safety/pg-helper.js';

let db: TestDb;
let pool: pg.Pool;
let store: PgLedgerStore;
const USER = 'a0000000-0000-4000-8000-000000000001';
const NOW = '2026-12-01T10:00:00.000Z';

beforeAll(async () => {
  db = await createTestDb('w10-ledger-store', true);
  pool = new pg.Pool({ connectionString: db.url, max: 4 });
  store = new PgLedgerStore(pool);
  await store.insertAccount({ code: '130', name: 'Bank', kind: 'asset', active: true, createdAt: NOW });
  await store.insertAccount({ code: '700', name: 'Przychody', kind: 'revenue', active: true, createdAt: NOW });
  await store.insertPeriod('2026-12');
});
afterAll(async () => {
  await pool.end();
  await db.drop();
});

const entry = (ref: string, debit = 1000, credit = 1000, period = '2026-12'): Entry => ({
  id: randomUUID(), period, bookedOn: '2026-12-01', description: 'Test', sourceKind: 'manual', sourceRef: ref, status: 'draft',
  reversesEntryId: null, openItemId: null, openItemEffect: null, settleMinor: null, createdBy: USER, createdByKind: 'human', createdAt: NOW,
  postedBy: null, postedAt: null,
  lines: [
    { lineNo: 1, accountCode: '130', side: 'debit', amountMinor: debit },
    { lineNo: 2, accountCode: '700', side: 'credit', amountMinor: credit },
  ],
});

describe('PgLedgerStore (Postgres)', () => {
  it('konto i okres: roundtrip i idempotencja', async () => {
    const dup = await store.insertAccount({ code: '130', name: 'Inna', kind: 'asset', active: true, createdAt: NOW });
    expect(dup.created).toBe(false);
    expect(dup.account.name).toBe('Bank');
    expect((await store.insertPeriod('2026-12')).created).toBe(false);
    await expect(pool.query(`INSERT INTO ledger_accounts (code, name, kind, created_at) VALUES ('1', 'x', 'asset', now())`)).rejects.toThrow();
    await expect(pool.query(`INSERT INTO ledger_periods (period) VALUES ('2026-13')`)).rejects.toThrow();
  });

  it('zapis: roundtrip z pozycjami, idempotencja po (sourceKind, sourceRef), saldo tylko z zaksiegowanych', async () => {
    const e = entry('r1');
    expect((await store.insertEntry(e)).created).toBe(true);
    const again = await store.insertEntry({ ...entry('r1'), id: randomUUID() });
    expect(again.created).toBe(false);
    expect(again.entry.id).toBe(e.id);
    const got = await store.getEntry(e.id);
    expect(got?.lines).toEqual(e.lines);
    expect(await store.trialBalance('2026-12')).toEqual([]);
    const posted = await store.markPosted(e.id, USER, NOW);
    expect(posted?.status).toBe('posted');
    expect(await store.markPosted(e.id, USER, NOW)).toBeUndefined();
    expect(await store.trialBalance('2026-12')).toEqual([
      { accountCode: '130', debitMinor: 1000, creditMinor: 0 },
      { accountCode: '700', debitMinor: 0, creditMinor: 1000 },
    ]);
  });

  it('trigger: niezbilansowany zapis nie zostaje zaksiegowany', async () => {
    const e = entry('unbalanced', 1000, 900);
    await store.insertEntry(e);
    await expect(store.markPosted(e.id, USER, NOW)).rejects.toThrow(/niezbilansowany/);
    expect((await store.getEntry(e.id))?.status).toBe('draft');
  });

  it('trigger: zaksiegowany zapis jest niezmienny, pozycji nie dopisze sie do zaksiegowanego', async () => {
    const e = entry('immutable');
    await store.insertEntry(e);
    await store.markPosted(e.id, USER, NOW);
    await expect(pool.query(`UPDATE ledger_entries SET description = 'zmiana' WHERE id = $1`, [e.id])).rejects.toThrow(/zaksiegowany/);
    await expect(pool.query(`INSERT INTO ledger_lines (entry_id, line_no, account_code, side, amount_minor) VALUES ($1, 3, '130', 'debit', 5)`, [e.id])).rejects.toThrow(/roboczego/);
  });

  it('okres: zamkniecie jednokierunkowe, ksiegowanie w zamknietym okresie odrzucone', async () => {
    await store.insertPeriod('2026-11');
    const e = entry('closed-period', 500, 500, '2026-11');
    await store.insertEntry(e);
    const closed = await store.closePeriod('2026-11', USER, NOW);
    expect(closed?.status).toBe('closed');
    await expect(store.markPosted(e.id, USER, NOW)).rejects.toThrow(/nie jest otwarty/);
    await expect(pool.query(`UPDATE ledger_periods SET status = 'open', closed_by = NULL, closed_at = NULL WHERE period = '2026-11'`)).rejects.toThrow();
    const again = await store.closePeriod('2026-11', 'b0000000-0000-4000-8000-000000000002', '2026-12-05T00:00:00.000Z');
    expect(again?.closedBy).toBe(USER);
  });

  it('storno: jeden na zapis (unikalnosc reverses_entry_id)', async () => {
    const e = entry('to-reverse');
    await store.insertEntry(e);
    await store.markPosted(e.id, USER, NOW);
    const rev: Entry = { ...entry('rev-1'), sourceKind: 'reversal', reversesEntryId: e.id };
    expect((await store.insertEntry(rev)).created).toBe(true);
    expect((await store.getEntryByReversed(e.id))?.id).toBe(rev.id);
    await expect(store.insertEntry({ ...entry('rev-2'), sourceKind: 'reversal', reversesEntryId: e.id })).rejects.toThrow();
  });

  it('rozrachunki i wyciag: unikalnosc, CHECK kwot, idempotentny import', async () => {
    const it1 = { id: randomUUID(), partnerRef: 'P1', kind: 'payable' as const, docRef: 'FV/1', amountMinor: 1000, openMinor: 1000, dueDate: '2026-12-31', status: 'pending' as const, entryId: null, createdAt: NOW };
    expect((await store.insertOpenItem(it1)).created).toBe(true);
    const dup = await store.insertOpenItem({ ...it1, id: randomUUID() });
    expect(dup.created).toBe(false);
    expect(dup.item.id).toBe(it1.id);
    await expect(store.updateOpenItem(it1.id, { openMinor: 2000, status: 'open' })).rejects.toThrow();
    const settled = await store.updateOpenItem(it1.id, { openMinor: 0, status: 'settled' });
    expect(settled?.status).toBe('settled');
    await expect(store.updateOpenItem(it1.id, { openMinor: 5, status: 'settled' })).rejects.toThrow();

    const bl = { id: randomUUID(), statementRef: 'S1', lineRef: 'L1', bookedOn: '2026-12-02', amountMinor: -1000, reference: 'FV/1', status: 'imported' as const, openItemId: null, entryId: null, importedAt: NOW };
    expect((await store.insertBankLine(bl)).created).toBe(true);
    expect((await store.insertBankLine({ ...bl, id: randomUUID() })).created).toBe(false);
    await expect(store.insertBankLine({ ...bl, id: randomUUID(), lineRef: 'L0', amountMinor: 0 })).rejects.toThrow();
    await expect(store.updateBankLine(bl.id, { status: 'matched' })).rejects.toThrow();
  });

  it('wniosek zamkniecia: jedna decyzja', async () => {
    const r = { period: '2026-12', status: 'pending' as const, requestedBy: USER, intentId: 'intent:1', requestedAt: NOW, decidedBy: null, decidedAt: null };
    expect((await store.insertCloseRequest(r)).created).toBe(true);
    expect((await store.insertCloseRequest(r)).created).toBe(false);
    expect((await store.decideCloseRequest('2026-12', 'approved', USER, NOW))?.status).toBe('approved');
    expect(await store.decideCloseRequest('2026-12', 'rejected', USER, NOW)).toBeUndefined();
  });

  it('uprawnienia: app_rw bez DELETE na tabelach ksiegi i bez UPDATE kwot', async () => {
    const tables = ['ledger_accounts', 'ledger_periods', 'ledger_entries', 'ledger_lines', 'ledger_open_items', 'ledger_bank_lines', 'ledger_close_requests'];
    const { rows } = await pool.query(
      `SELECT has_table_privilege('app_rw', t, 'DELETE') d, has_table_privilege('app_rw', t, 'TRUNCATE') tr, has_table_privilege('app_rw', t, 'INSERT') i FROM unnest($1::text[]) t`,
      [tables],
    );
    for (const r of rows) {
      expect(r['d']).toBe(false);
      expect(r['tr']).toBe(false);
      expect(r['i']).toBe(true);
    }
    const col = await pool.query(`SELECT has_column_privilege('app_rw', 'ledger_lines', 'amount_minor', 'UPDATE') a, has_column_privilege('app_rw', 'ledger_entries', 'description', 'UPDATE') b`);
    expect(col.rows[0]).toEqual({ a: false, b: false });
  });
});
