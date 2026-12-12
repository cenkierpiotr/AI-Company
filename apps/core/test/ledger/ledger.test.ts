import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { parse } from 'yaml';
import { describe, expect, it } from 'vitest';
import { FakeClock } from '@acos/testing';
import { FakeInboxSink } from '../../src/policy/engine.js';
import { FakeAuditSink } from '../../src/safety/fake-audit-sink.js';
import { LedgerError, LedgerService, type LedgerActor } from '../../src/ledger/service.js';
import { InMemoryLedgerStore } from '../../src/ledger/store.js';
import { FakeBankStatementPort } from '../../src/ledger/ports.js';
import { createLedger, isLedgerEnabled } from '../../src/ledger/wire.js';
import { LEDGER_CLOSE_INTENT } from '../../src/ledger/types.js';

const ROOT = resolve(__dirname, '../../../..');
const H1: LedgerActor = { kind: 'human', id: '00000000-0000-4000-8000-0000000000a1' };
const H2: LedgerActor = { kind: 'human', id: '00000000-0000-4000-8000-0000000000a2' };
const AGENT: LedgerActor = { kind: 'agent', id: '00000000-0000-4000-8000-000000000c20' };

async function setup() {
  const clock = new FakeClock(new Date('2026-12-01T10:00:00Z'));
  const store = new InMemoryLedgerStore();
  const inbox = new FakeInboxSink();
  const audit = new FakeAuditSink();
  const bank = new FakeBankStatementPort();
  let n = 0;
  const svc = new LedgerService({ clock, store, inbox, audit, bank, newId: () => `00000000-0000-4000-8000-${String(++n).padStart(12, '0')}` });
  await svc.seedChart(H1);
  await svc.openPeriod('2026-12', H1);
  return { svc, store, inbox, audit, bank };
}

const lines = (amt: number) => [
  { accountCode: '401', side: 'debit' as const, amountMinor: amt },
  { accountCode: '202', side: 'credit' as const, amountMinor: amt },
];
const code = async (p: Promise<unknown>): Promise<string> => p.then(() => 'OK', (e: unknown) => (e instanceof LedgerError ? e.code : 'OTHER'));

describe('Ledger: plan kont i zapisy', () => {
  it('plan kont: idempotentny, tylko czlowiek, zly kod/rodzaj odrzucone', async () => {
    const s = await setup();
    expect(await s.svc.seedChart(H1)).toBe(0);
    expect(await code(s.svc.addAccount({ code: '555', name: 'X', kind: 'expense' }, AGENT))).toBe('FORBIDDEN');
    expect(await code(s.svc.addAccount({ code: 'ab', name: 'X', kind: 'expense' }, H1))).toBe('INVALID');
    expect(await code(s.svc.addAccount({ code: '401', name: 'Inna', kind: 'asset' }, H1))).toBe('CONFLICT');
    expect(await code(s.svc.addAccount({ code: '556', name: '', kind: 'expense' }, H1))).toBe('INVALID');
  });

  it('NEGATYWNY: zapis niezbilansowany, jedna pozycja, zerowa/ulamkowa kwota, nieznane konto', async () => {
    const s = await setup();
    const base = { bookedOn: '2026-12-02', description: 'Test', sourceRef: 'm1' };
    const bad = [
      [{ accountCode: '401', side: 'debit' as const, amountMinor: 100 }, { accountCode: '202', side: 'credit' as const, amountMinor: 99 }],
      [{ accountCode: '401', side: 'debit' as const, amountMinor: 100 }],
      [{ accountCode: '401', side: 'debit' as const, amountMinor: 0 }, { accountCode: '202', side: 'credit' as const, amountMinor: 0 }],
      [{ accountCode: '401', side: 'debit' as const, amountMinor: 1.5 }, { accountCode: '202', side: 'credit' as const, amountMinor: 1.5 }],
      [{ accountCode: '999', side: 'debit' as const, amountMinor: 5 }, { accountCode: '202', side: 'credit' as const, amountMinor: 5 }],
    ];
    for (const l of bad) expect(await code(s.svc.createEntry({ ...base, lines: l }, H1))).toBe('INVALID');
    expect(s.store.entries.size).toBe(0);
  });

  it('opis z dlugim numerem (rachunek) odrzucony; zla data odrzucona', async () => {
    const s = await setup();
    expect(await code(s.svc.createEntry({ bookedOn: '2026-12-02', description: 'Przelew na 12345678901234567890123456', sourceRef: 'm2', lines: lines(5) }, H1))).toBe('INVALID');
    expect(await code(s.svc.createEntry({ bookedOn: '2026-13-02', description: 'x', sourceRef: 'm3', lines: lines(5) }, H1))).toBe('INVALID');
  });

  it('idempotencja: to samo zrodlo dwa razy = jeden zapis; puste/duplikat nie tworzy drugiego', async () => {
    const s = await setup();
    const a = await s.svc.createEntry({ bookedOn: '2026-12-02', description: 'Koszt', sourceRef: 'm4', lines: lines(100) }, H1);
    const b = await s.svc.createEntry({ bookedOn: '2026-12-02', description: 'Koszt', sourceRef: 'm4', lines: lines(100) }, H1);
    expect(a.created).toBe(true);
    expect(b.created).toBe(false);
    expect(b.entry.id).toBe(a.entry.id);
    expect(s.store.entries.size).toBe(1);
  });

  it('ksiegowanie: agent FORBIDDEN, autor-czlowiek FORBIDDEN (cztery oczy), inny czlowiek OK, drugi raz idempotentnie', async () => {
    const s = await setup();
    const { entry } = await s.svc.createEntry({ bookedOn: '2026-12-02', description: 'Koszt', sourceRef: 'm5', lines: lines(100) }, H1);
    expect(await code(s.svc.postEntry(entry.id, AGENT))).toBe('FORBIDDEN');
    expect(await code(s.svc.postEntry(entry.id, H1))).toBe('FORBIDDEN');
    const r = await s.svc.postEntry(entry.id, H2);
    expect(r.posted).toBe(true);
    expect(r.entry.status).toBe('posted');
    expect((await s.svc.postEntry(entry.id, H2)).posted).toBe(false);
    const tb = await s.svc.trialBalance('2026-12');
    expect(tb.balanced).toBe(true);
    expect(tb.rows).toEqual([
      { accountCode: '202', debitMinor: 0, creditMinor: 100 },
      { accountCode: '401', debitMinor: 100, creditMinor: 0 },
    ]);
  });

  it('agent moze utworzyc szkic, a ksiegowac moze dowolny czlowiek', async () => {
    const s = await setup();
    const { entry } = await s.svc.createEntry({ bookedOn: '2026-12-02', description: 'Koszt', sourceRef: 'm6', lines: lines(7) }, AGENT);
    expect(entry.status).toBe('draft');
    expect((await s.svc.postEntry(entry.id, H1)).posted).toBe(true);
  });

  it('NEGATYWNY: zapis w okresie nieotwartym i zamknietym', async () => {
    const s = await setup();
    expect(await code(s.svc.createEntry({ bookedOn: '2027-01-05', description: 'x', sourceRef: 'm7', lines: lines(5) }, H1))).toBe('CONFLICT');
    await s.svc.openPeriod('2026-11', H1);
    const { entry } = await s.svc.createEntry({ bookedOn: '2026-11-05', description: 'x', sourceRef: 'm8', lines: lines(5) }, H1);
    await s.svc.postEntry(entry.id, H2);
    await s.svc.requestClose('2026-11', H1);
    await s.svc.decideClose('2026-11', true, H2);
    expect(await code(s.svc.createEntry({ bookedOn: '2026-11-20', description: 'x', sourceRef: 'm9', lines: lines(5) }, H1))).toBe('CONFLICT');
  });

  it('NEGATYWNY: szkic utworzony przed zamknieciem nie moze byc zaksiegowany po zamknieciu (zamkniecie blokuje szkice)', async () => {
    const s = await setup();
    await s.svc.createEntry({ bookedOn: '2026-12-02', description: 'x', sourceRef: 'm10', lines: lines(5) }, H1);
    expect(await code(s.svc.requestClose('2026-12', H1))).toBe('CONFLICT');
  });

  it('korekta tylko storno: brak edycji, storno szkicem z odwroconymi stronami, jedno na zapis, storno storna zabronione', async () => {
    const s = await setup();
    const { entry } = await s.svc.createEntry({ bookedOn: '2026-12-02', description: 'Koszt', sourceRef: 'm11', lines: lines(100) }, H1);
    expect(await code(s.svc.reverseEntry(entry.id, '2026-12-03', H2))).toBe('CONFLICT');
    await s.svc.postEntry(entry.id, H2);
    expect(await code(s.svc.reverseEntry(entry.id, '2026-12-03', AGENT))).toBe('FORBIDDEN');
    const rev = await s.svc.reverseEntry(entry.id, '2026-12-03', H2);
    expect(rev.created).toBe(true);
    expect(rev.entry.status).toBe('draft');
    expect(rev.entry.reversesEntryId).toBe(entry.id);
    expect(rev.entry.lines.map((l) => l.side)).toEqual(['credit', 'debit']);
    expect((await s.svc.reverseEntry(entry.id, '2026-12-03', H2)).created).toBe(false);
    await s.svc.postEntry(rev.entry.id, H1);
    expect(await code(s.svc.reverseEntry(rev.entry.id, '2026-12-04', H2))).toBe('CONFLICT');
    const tb = await s.svc.trialBalance('2026-12');
    expect(tb.rows.every((r) => r.debitMinor === r.creditMinor)).toBe(true);
    // store nie ma sciezki edycji zaksiegowanego zapisu
    expect(await s.store.markPosted(entry.id, H1.id, '2026-12-01T10:00:00.000Z')).toBeUndefined();
  });
});

describe('Ledger: P2P i rozrachunki', () => {
  const fact = { invoiceId: 'inv-0001', partnerRef: 'dost-1', docRef: 'FV/2026/12/1', netMinor: 1000, vatMinor: 230, dueDate: '2026-12-20', bookedOn: '2026-12-05', expenseAccount: '401' };

  it('szkic z faktury P2P: Wn koszt+VAT, Ma zobowiazanie, rozrachunek pending, pozycja w inboxie; idempotentne', async () => {
    const s = await setup();
    const r = await s.svc.draftFromP2pInvoice(fact, AGENT);
    expect(r.created).toBe(true);
    expect(r.entry.lines.map((l) => [l.accountCode, l.side, l.amountMinor])).toEqual([
      ['401', 'debit', 1000],
      ['221', 'debit', 230],
      ['202', 'credit', 1230],
    ]);
    expect([...s.store.openItems.values()][0]?.status).toBe('pending');
    expect(s.inbox.items.length).toBe(1);
    const again = await s.svc.draftFromP2pInvoice(fact, AGENT);
    expect(again.created).toBe(false);
    expect(s.store.openItems.size).toBe(1);
    expect(s.inbox.items.length).toBe(1);
  });

  it('P2P: bledne dane odrzucone, duplikat dokumentu pod innym invoiceId = CONFLICT', async () => {
    const s = await setup();
    expect(await code(s.svc.draftFromP2pInvoice({ ...fact, netMinor: 0 }, AGENT))).toBe('INVALID');
    expect(await code(s.svc.draftFromP2pInvoice({ ...fact, vatMinor: -1 }, AGENT))).toBe('INVALID');
    expect(await code(s.svc.draftFromP2pInvoice({ ...fact, expenseAccount: '999' }, AGENT))).toBe('INVALID');
    await s.svc.draftFromP2pInvoice(fact, AGENT);
    expect(await code(s.svc.draftFromP2pInvoice({ ...fact, invoiceId: 'inv-0002' }, AGENT))).toBe('CONFLICT');
  });

  it('rozrachunek aktywuje sie dopiero po zaksiegowaniu; storno zapisu z rozrachunkiem zablokowane', async () => {
    const s = await setup();
    const { entry } = await s.svc.draftFromP2pInvoice(fact, AGENT);
    expect([...s.store.openItems.values()][0]?.status).toBe('pending');
    await s.svc.postEntry(entry.id, H1);
    expect([...s.store.openItems.values()][0]?.status).toBe('open');
    expect(await code(s.svc.reverseEntry(entry.id, '2026-12-06', H2))).toBe('CONFLICT');
  });
});

describe('Ledger: wyciag bankowy (draft)', () => {
  const fact = { invoiceId: 'inv-0001', partnerRef: 'dost-1', docRef: 'FV/2026/12/1', netMinor: 1000, vatMinor: 230, dueDate: '2026-12-20', bookedOn: '2026-12-05', expenseAccount: '401' };

  async function withOpenPayable() {
    const s = await setup();
    const { entry } = await s.svc.draftFromP2pInvoice(fact, AGENT);
    await s.svc.postEntry(entry.id, H1);
    return s;
  }

  it('import idempotentny, numer rachunku w tytule maskowany', async () => {
    const s = await setup();
    s.bank.statements.set('st-1', [{ lineRef: 'l1', bookedOn: '2026-12-10', amountMinor: -1230, reference: 'FV/2026/12/1 na rachunek 12345678901234567890123456' }]);
    expect(await s.svc.importStatement('st-1', AGENT)).toEqual({ imported: 1, duplicates: 0 });
    expect(await s.svc.importStatement('st-1', AGENT)).toEqual({ imported: 0, duplicates: 1 });
    const l = [...s.store.bankLines.values()][0];
    expect(l?.reference).toContain('[nr]');
    expect(l?.reference).not.toMatch(/\d{10,}/);
  });

  it('import: tryb inny niz draft = FORBIDDEN, brak konektora = CONFLICT, zero w wierszu = INVALID', async () => {
    const s = await setup();
    const live = { mode: 'execute', fetchStatement: async () => [] };
    const svc = new LedgerService({ clock: new FakeClock(new Date('2026-12-01T10:00:00Z')), store: s.store, inbox: s.inbox, audit: s.audit, bank: live });
    expect(await code(svc.importStatement('st-1', AGENT))).toBe('FORBIDDEN');
    const none = new LedgerService({ clock: new FakeClock(new Date('2026-12-01T10:00:00Z')), store: s.store, inbox: s.inbox, audit: s.audit });
    expect(await code(none.importStatement('st-1', AGENT))).toBe('CONFLICT');
    s.bank.statements.set('st-z', [{ lineRef: 'z', bookedOn: '2026-12-10', amountMinor: 0, reference: 'x' }]);
    expect(await code(s.svc.importStatement('st-z', AGENT))).toBe('INVALID');
  });

  it('dopasowanie: wyplyw rozlicza zobowiazanie szkicem zapisu; ksiegowanie czlowiekiem zamyka rozrachunek', async () => {
    const s = await withOpenPayable();
    s.bank.statements.set('st-2', [{ lineRef: 'l1', bookedOn: '2026-12-10', amountMinor: -1230, reference: 'Zaplata FV/2026/12/1' }]);
    await s.svc.importStatement('st-2', AGENT);
    const line = [...s.store.bankLines.values()][0]!;
    const m = await s.svc.matchBankLine(line.id, AGENT);
    expect(m.status).toBe('matched');
    expect(m.entry?.status).toBe('draft');
    expect(m.entry?.lines.map((l) => [l.accountCode, l.side])).toEqual([['202', 'debit'], ['130', 'credit']]);
    expect([...s.store.openItems.values()][0]?.openMinor).toBe(1230);
    expect((await s.svc.matchBankLine(line.id, AGENT)).entry?.id).toBe(m.entry?.id);
    await s.svc.postEntry(m.entry!.id, H2);
    const item = [...s.store.openItems.values()][0]!;
    expect(item.status).toBe('settled');
    expect(item.openMinor).toBe(0);
  });

  it('wplata czesciowa zostawia saldo, nadpłata/brak dokumentu/zly znak = unmatched + inbox', async () => {
    const s = await withOpenPayable();
    s.bank.statements.set('st-3', [
      { lineRef: 'a', bookedOn: '2026-12-10', amountMinor: -230, reference: 'FV/2026/12/1 czesc' },
      { lineRef: 'b', bookedOn: '2026-12-10', amountMinor: -99999, reference: 'FV/2026/12/1 za duzo' },
      { lineRef: 'c', bookedOn: '2026-12-10', amountMinor: -10, reference: 'nieznany' },
      { lineRef: 'd', bookedOn: '2026-12-10', amountMinor: 10, reference: 'FV/2026/12/1 wplyw' },
    ]);
    await s.svc.importStatement('st-3', AGENT);
    const ls = [...s.store.bankLines.values()];
    const inboxBefore = s.inbox.items.length;
    const res = [];
    for (const l of ls) res.push((await s.svc.matchBankLine(l.id, AGENT)).status);
    expect(res).toEqual(['matched', 'unmatched', 'unmatched', 'unmatched']);
    expect(s.inbox.items.length).toBe(inboxBefore + 1 + 3);
    const first = [...s.store.entries.values()].find((e) => e.sourceKind === 'bank')!;
    await s.svc.postEntry(first.id, H2);
    const item = [...s.store.openItems.values()][0]!;
    expect(item.openMinor).toBe(1000);
    expect(item.status).toBe('open');
  });

  it('dwa rozrachunki pasujace do tytulu = niejednoznaczne, nie ksieguje sie samo', async () => {
    const s = await withOpenPayable();
    const f2 = { ...fact, invoiceId: 'inv-0002', docRef: 'FV/2026/12/1A' };
    const { entry } = await s.svc.draftFromP2pInvoice(f2, AGENT);
    await s.svc.postEntry(entry.id, H1);
    s.bank.statements.set('st-4', [{ lineRef: 'x', bookedOn: '2026-12-10', amountMinor: -100, reference: 'FV/2026/12/1A' }]);
    await s.svc.importStatement('st-4', AGENT);
    const l = [...s.store.bankLines.values()][0]!;
    expect((await s.svc.matchBankLine(l.id, AGENT)).status).toBe('unmatched');
  });
});

describe('Ledger: zamkniecie okresu', () => {
  it('wniosek: pozycja inboxu intent.ledger.close, idempotentny; zamknac moze tylko czlowiek inny niz wnioskujacy', async () => {
    const s = await setup();
    const { entry } = await s.svc.createEntry({ bookedOn: '2026-12-02', description: 'x', sourceRef: 'c1', lines: lines(5) }, H1);
    await s.svc.postEntry(entry.id, H2);
    const r = await s.svc.requestClose('2026-12', AGENT);
    expect(r.created).toBe(true);
    expect((await s.svc.requestClose('2026-12', AGENT)).created).toBe(false);
    expect(s.inbox.items.filter((i) => i.type === LEDGER_CLOSE_INTENT).length).toBe(1);
    expect(await code(s.svc.decideClose('2026-12', true, AGENT))).toBe('FORBIDDEN');
    const done = await s.svc.decideClose('2026-12', true, H1);
    expect(done.period.status).toBe('closed');
    expect((await s.svc.decideClose('2026-12', true, H1)).period.status).toBe('closed');
    expect(await code(s.svc.requestClose('2026-12', H2))).toBe('CONFLICT');
    expect(await code(s.svc.createEntry({ bookedOn: '2026-12-09', description: 'x', sourceRef: 'c2', lines: lines(5) }, H1))).toBe('CONFLICT');
  });

  it('wnioskujacy czlowiek nie zatwierdza wlasnego wniosku; odrzucenie zostawia okres otwarty', async () => {
    const s = await setup();
    await s.svc.requestClose('2026-12', H1);
    expect(await code(s.svc.decideClose('2026-12', true, H1))).toBe('FORBIDDEN');
    const rej = await s.svc.decideClose('2026-12', false, H2);
    expect(rej.period.status).toBe('open');
    expect(rej.request.status).toBe('rejected');
    expect(await code(s.svc.decideClose('2026-12', true, H1))).toBe('CONFLICT');
  });

  it('brak wniosku / nieznany okres / zly format', async () => {
    const s = await setup();
    expect(await code(s.svc.decideClose('2026-12', true, H1))).toBe('NOT_FOUND');
    expect(await code(s.svc.requestClose('2030-01', H1))).toBe('NOT_FOUND');
    expect(await code(s.svc.requestClose('2026-13', H1))).toBe('INVALID');
    expect(await code(s.svc.openPeriod('2026-12', AGENT))).toBe('FORBIDDEN');
  });
});

describe('Ledger: wiring, proces, agenci', () => {
  it('modul domyslnie wylaczony, wlaczany LEDGER_ENABLED=1', () => {
    const base = { db: { query: async () => ({ rows: [] }) }, clock: new FakeClock(new Date('2026-12-01T10:00:00Z')), inbox: new FakeInboxSink(), audit: new FakeAuditSink() };
    expect(isLedgerEnabled({})).toBe(false);
    expect(createLedger({ ...base, env: {} })).toBeUndefined();
    expect(createLedger({ ...base, env: { LEDGER_ENABLED: '1' } })?.service).toBeInstanceOf(LedgerService);
  });

  it('proces ma dokladnie jeden krok approval na intent.ledger.close; agenci tylko z allowlisty narzedzi', () => {
    const proc = parse(readFileSync(resolve(ROOT, 'processes/accounting-close.yaml'), 'utf8')) as { steps: { kind: string; intent_type?: string }[] };
    expect(proc.steps.filter((x) => x.kind === 'approval')).toEqual([{ id: 'approval', kind: 'approval', zone: 'critical', intent_type: LEDGER_CLOSE_INTENT }]);
    const allow = ['query_domain', 'vector_search', 'propose_intent', 'request_approval', 'record_kpi_metric'];
    for (const f of ['poster', 'bank-reconciler', 'period-closer']) {
      const a = parse(readFileSync(resolve(ROOT, `agents/ledger/${f}.yaml`), 'utf8')) as { max_autonomy: number; tools: string[] };
      expect(a.max_autonomy).toBe(1);
      for (const t of a.tools) expect(allow).toContain(t);
    }
  });
});
