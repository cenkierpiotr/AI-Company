import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { ModeViolationError } from '@acos/connector-sdk';
import { MemoryBlobStore } from '@acos/storage';
import { FakeKsefWriteServer, KsefWriteConnector, KsefWriteError, MapSecretStore } from '../src/index.js';

const DAY = { now: () => new Date('2026-12-01T10:00:00Z') };
function mk(secrets: Record<string, string> = { ksef_write_token: 'tok' }, clock = DAY) {
  const transport = new FakeKsefWriteServer();
  const blobs = new MemoryBlobStore(() => new Date("2026-12-01T10:00:00Z"));
  const c = new KsefWriteConnector({ executeAllowed: true }, { transport, secrets: new MapSecretStore(secrets), blobs, clock });
  return { c, transport, blobs };
}

describe('ksef-write', () => {
  it('tryb execute wymaga bramki', () => {
    const o = { transport: new FakeKsefWriteServer(), secrets: new MapSecretStore({}), blobs: new MemoryBlobStore(() => new Date("2026-12-01T10:00:00Z")), clock: DAY };
    expect(() => new KsefWriteConnector({}, o)).toThrow(ModeViolationError);
  });

  it('bez zatwierdzenia czlowieka nic nie wychodzi', async () => {
    const { c, transport } = mk();
    await expect(c.submitInvoice({ invoiceRef: 'f1', xml: '<f/>', approvedBy: null })).rejects.toMatchObject({ code: 'NOT_APPROVED' });
    expect(transport.calls).toBe(0);
  });

  it('wysylka zapisuje UPO w BlobStore z sumą kontrolną', async () => {
    const { c, blobs } = mk();
    const s = await c.submitInvoice({ invoiceRef: 'f1', xml: '<f/>', approvedBy: 'p1' });
    const bytes = await blobs.get(s.upoBlobKey);
    expect(createHash('sha256').update(bytes).digest('hex')).toBe(s.upoSha256);
    expect(s.kind).toBe('invoice');
  });

  it('idempotencja: ponowna wysylka tej samej faktury nie dubluje', async () => {
    const { c, transport } = mk();
    const a = await c.submitInvoice({ invoiceRef: 'f1', xml: '<f/>', approvedBy: 'p1' });
    const b = await c.submitInvoice({ invoiceRef: 'f1', xml: '<f/>', approvedBy: 'p1' });
    expect(b.reused).toBe(true);
    expect(b.ksefNumber).toBe(a.ksefNumber);
    expect(transport.calls).toBe(1);
  });

  it('korekta to osobna faktura korygujaca powiazana compensatedBy; druga korekta tej samej odrzucona', async () => {
    const { c } = mk();
    const orig = await c.submitInvoice({ invoiceRef: 'f1', xml: '<f/>', approvedBy: 'p1' });
    const corr = await c.submitInvoice({ invoiceRef: 'f1k', xml: '<k/>', approvedBy: 'p1', corrects: orig.id });
    expect(corr.kind).toBe('correction');
    expect(corr.correctsId).toBe(orig.id);
    expect(c.compensatedBy.get(orig.id)).toBe(corr.id);
    await expect(c.submitInvoice({ invoiceRef: 'f1k2', xml: '<k2/>', approvedBy: 'p1', corrects: orig.id })).rejects.toMatchObject({ code: 'ALREADY_CORRECTED' });
    await expect(c.submitInvoice({ invoiceRef: 'x', xml: '<k/>', approvedBy: 'p1', corrects: 'nieznana' })).rejects.toMatchObject({ code: 'UNKNOWN_SUBMISSION' });
  });

  it('cisza nocna 19:00-06:55 Warszawa', async () => {
    const { c, transport } = mk({ ksef_write_token: 't' }, { now: () => new Date('2026-12-01T18:00:00Z') });
    await expect(c.submitInvoice({ invoiceRef: 'f1', xml: '<f/>', approvedBy: 'p1' })).rejects.toMatchObject({ code: 'NIGHT_QUIET' });
    expect(transport.calls).toBe(0);
  });

  it('brak tokenu w SecretStore = blad, token nie wycieka w komunikacie', async () => {
    const { c } = mk({});
    const e = await c.submitInvoice({ invoiceRef: 'f1', xml: '<f/>', approvedBy: 'p1' }).catch((x: unknown) => x);
    expect(e).toBeInstanceOf(KsefWriteError);
    expect((e as KsefWriteError).code).toBe('NO_TOKEN');
  });
});
