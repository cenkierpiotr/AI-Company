import { describe, expect, it } from 'vitest';
import { dedupKey } from '../../src/p2p/ingest/canonical.js';
import { ALL_DATES, CORR, DOC, canon, fixtureSource, harness } from './helpers.js';

describe('deduplikacja i laczenie zrodel (M3-T02)', () => {
  it('ponowny ingest tej samej partii nie tworzy duplikatow', async () => {
    const h = harness();
    const src = fixtureSource(['01-vat.xml', '02-vat.xml', '03-vat.xml']);
    const first = await h.svc.ingestFromSource(src, ALL_DATES, 'ksef', CORR);
    const n = h.repo.records.size;
    expect(n).toBe(3);
    const evts = h.publisher.published.length;
    const second = await h.svc.ingestFromSource(src, ALL_DATES, 'ksef', CORR);
    expect(h.repo.records.size).toBe(n);
    expect(second.duplicates).toBe(3);
    expect(first.ingested).toBe(3);
    expect(h.publisher.published.length).toBe(evts);
  });

  it('klucz dedup: ksef_number lub hash NIP|numer|brutto|data, inny dla innej kwoty', () => {
    const a = dedupKey(canon());
    expect(a).toMatch(/^[0-9a-f]{64}$/);
    expect(dedupKey(canon({ grossMinor: 12301 }))).not.toBe(a);
  });

  it('ta sama faktura bez numeru KSeF (plik) jest wykryta po hashu', async () => {
    const h = harness();
    await h.svc.ingest(canon({ ksefNumber: null, source: 'file' }), DOC, CORR);
    const r = await h.svc.ingest(canon({ ksefNumber: null, source: 'file' }), { ...DOC, sha256: 'd'.repeat(64) }, CORR);
    expect(r.status).toBe('duplicate');
    expect(h.repo.records.size).toBe(1);
  });

  it('PDF przed KSeF: rekord pending_aux jest awansowany przez KSeF, dokument zostaje', async () => {
    const h = harness();
    const aux = await h.svc.ingestText('pdf', 'Faktura FV/1 Dostawca razem 123,00 PLN', 'pdf-1', CORR);
    expect(aux.status).toBe('pending_aux');
    expect(h.publisher.published.map((p) => p.subject)).toEqual(['evt.invoice.ingested']);
    const r = await h.svc.ingest(canon(), DOC, CORR);
    expect(r.status).toBe('promoted');
    expect(h.repo.records.size).toBe(1);
    const rec = [...h.repo.records.values()][0]!;
    expect(rec.status).toBe('ingested');
    expect(rec.documents.map((d) => d.source).sort()).toEqual(['ksef', 'pdf']);
    expect(h.publisher.published.some((p) => p.subject === 'intent.p2p.verify_counterparty')).toBe(true);
  });

  it('PDF po KSeF: tylko dokument dolaczony, bez nowego rekordu i bez intencji', async () => {
    const h = harness();
    await h.svc.ingest(canon(), DOC, CORR);
    const published = h.publisher.published.length;
    const r = await h.svc.ingestText('pdf', 'Faktura FV/1 Dostawca razem 123,00 PLN', 'pdf-2', CORR);
    expect(r.status).toBe('attached');
    expect(h.repo.records.size).toBe(1);
    expect([...h.repo.records.values()][0]!.documents).toHaveLength(2);
    expect(h.publisher.published.length).toBe(published);
  });

  it('audyt przy kazdym ingescie, bez PII w meta', async () => {
    const h = harness();
    await h.svc.ingest(canon(), DOC, CORR);
    expect(h.audit.entries).toHaveLength(1);
    expect(JSON.stringify(h.audit.entries[0]!.meta)).not.toContain('5252248481');
    expect(h.audit.entries[0]!.payload).toBeDefined();
  });
});
