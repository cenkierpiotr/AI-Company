import { describe, expect, it } from 'vitest';
import { LeadSourceRegistry, type LeadSource } from '../../src/leadgen/sources.js';
import { FakeAuditSink } from '../../src/safety/fake-audit-sink.js';

describe('rejestr zrodel leadow', () => {
  it('odrzuca zrodlo bez podstawy prawnej, pol dozwolonych lub retencji', async () => {
    const r = new LeadSourceRegistry(new FakeAuditSink());
    const ok: LeadSource = { code: 'ceidg', legalBasis: 'legitimate_interest', allowedFields: ['company', 'email'], retentionDays: 90 };
    await expect(r.register({ ...ok, legalBasis: undefined } as never)).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
    await expect(r.register({ ...ok, legalBasis: 'whatever' } as never)).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
    await expect(r.register({ ...ok, allowedFields: [] })).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
    await expect(r.register({ ...ok, retentionDays: 0 })).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
    await expect(r.register({ ...ok, retentionDays: 5000 })).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
    await expect(r.register({ ...ok, code: 'Zle Kod' })).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
  });

  it('rejestruje poprawne zrodlo, wpis w audycie bez danych, duplikat kodu odrzucony', async () => {
    const audit = new FakeAuditSink();
    const r = new LeadSourceRegistry(audit);
    const s = await r.register({ code: 'ceidg', legalBasis: 'legitimate_interest', allowedFields: ['company'], retentionDays: 90 });
    expect(r.get('ceidg')).toEqual(s);
    expect(audit.entries[0]?.action).toBe('leadgen.source.registered');
    await expect(
      r.register({ code: 'ceidg', legalBasis: 'consent', allowedFields: ['company'], retentionDays: 30 }),
    ).rejects.toMatchObject({ code: 'CONFLICT' });
  });

  it('pola spoza allowed_fields sa odrzucane przy przyjeciu leada', async () => {
    const r = new LeadSourceRegistry(new FakeAuditSink());
    await r.register({ code: 'ceidg', legalBasis: 'legitimate_interest', allowedFields: ['company', 'email'], retentionDays: 90 });
    expect(() => r.filterFields('ceidg', { company: 'X', email: 'a@b.pl', pesel: '1' })).toThrow(/pesel/);
    expect(r.filterFields('ceidg', { company: 'X', email: 'a@b.pl' })).toEqual({ company: 'X', email: 'a@b.pl' });
  });
});
