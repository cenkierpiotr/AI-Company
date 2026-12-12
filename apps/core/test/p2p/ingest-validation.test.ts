import { describe, expect, it } from 'vitest';
import { validateInvoice } from '../../src/p2p/ingest/validation.js';
import { ALL_DATES, CORR, canon, fixtureSource, harness } from './helpers.js';

describe('walidacja faktury (M3-T02)', () => {
  it('poprawna faktura PLN przechodzi', () => {
    expect(validateInvoice(canon(), CORR).ok).toBe(true);
  });

  it('EUR daje INVOICE_CURRENCY_UNSUPPORTED z podpowiedzią naprawy i bez pozycji w inboxie', async () => {
    const h = harness();
    const r = await h.svc.ingest(canon({ currency: 'EUR' }), { source: 'ksef', blobRef: 'b', sha256: 'b'.repeat(64), mime: 'application/xml' }, CORR);
    expect(r.status).toBe('rejected');
    if (r.status === 'rejected') {
      expect(r.error.code).toBe('INVOICE_CURRENCY_UNSUPPORTED');
      expect(r.error.fix_hint).toBeTruthy();
    }
    expect(h.repo.records.size).toBe(0);
  });

  it('zly NIP (suma kontrolna) odrzuca fakture i tworzy Wymaga uwagi', async () => {
    const h = harness();
    const r = await h.svc.ingest(canon({ nip: '5252248482' }), { source: 'ksef', blobRef: 'b', sha256: 'c'.repeat(64), mime: 'application/xml' }, CORR);
    expect(r.status).toBe('rejected');
    expect(h.inbox.items).toHaveLength(1);
    expect(h.inbox.items[0]?.type).toBe('invoice_attention');
  });

  it('netto + VAT musi dawac brutto', () => {
    const v = validateInvoice(canon({ vatMinor: 2400 }), CORR);
    expect(v.ok).toBe(false);
  });

  it('kwota ujemna tylko dla korekty; korekta bez wskazania wymaga uwagi', () => {
    expect(validateInvoice(canon({ grossMinor: -12300, netMinor: -10000, vatMinor: -2300 }), CORR).ok).toBe(false);
    const kor = canon({ kind: 'correction', grossMinor: -12300, netMinor: -10000, vatMinor: -2300, correction: null });
    const v = validateInvoice(kor, CORR);
    expect(v.ok).toBe(false);
    if (!v.ok) expect(v.attention).toBe(true);
  });

  it('fixtury KSeF: EUR odrzucone, reszta przyjeta (korekty bez celu jako needs_attention)', async () => {
    const h = harness();
    const res = await h.svc.ingestFromSource(fixtureSource(), ALL_DATES, 'file', CORR);
    expect(res.rejected).toBeGreaterThanOrEqual(1);
    const eur = res.outcomes.filter((o) => o.status === 'rejected' && o.error.code === 'INVOICE_CURRENCY_UNSUPPORTED');
    expect(eur.length).toBeGreaterThanOrEqual(1);
    expect(res.ingested + res.duplicates + res.rejected).toBe(20);
  });
});
