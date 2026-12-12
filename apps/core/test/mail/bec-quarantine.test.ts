import { describe, expect, it } from 'vitest';
import type { AuditEntry, AuditSink } from '@acos/contracts';
import { hashIban } from '../../src/mail/bec-guard.js';
import { InMemoryVendorRegistry } from '../../src/mail/vendor-registry.js';
import { screenInboundMail } from '../../src/mail/bec-quarantine.js';
import { QuarantinePipeline } from '../../src/quarantine/pipeline.js';
import { FakeQuarantinedLlm, RecordingPrivilegedLlm } from '../quarantine/fakes.js';

const VENDOR_ID = '11111111-1111-4111-8111-111111111111';
const ACTOR = '22222222-2222-4222-8222-222222222222';
const GOOD_IBAN = 'PL61109010140000071219812874';
const BAD_IBAN = 'PL27114020040000300201355387';

class MemAudit implements AuditSink {
  readonly entries: AuditEntry[] = [];
  async append(e: AuditEntry): Promise<void> {
    this.entries.push(e);
  }
}

function setup() {
  const registry = new InMemoryVendorRegistry([
    { id: VENDOR_ID, name: 'Acme Sp. z o.o.', domains: ['acme.pl'], approvedIbanHashes: [hashIban(GOOD_IBAN)], callbackChannels: ['+48221234567'] },
  ]);
  const audit = new MemAudit();
  const llm = new FakeQuarantinedLlm();
  const pipeline = new QuarantinePipeline({ quarantined: llm, privileged: new RecordingPrivilegedLlm() });
  const deps = { registry, pipeline, audit, ownDomains: ['moja.pl'], executives: ['Jan Kowalski'], actorId: ACTOR };
  return { deps, audit, llm };
}

const clean = {
  from: 'faktury@acme.pl',
  authenticationResults: 'spf=pass dkim=pass dmarc=pass',
  subject: 'Faktura 1',
  body: `Prosze o platnosc na ${GOOD_IBAN}.`,
};

describe('screenInboundMail', () => {
  it('wysokie ryzyko: kwarantanna, blokada i audyt', async () => {
    const { deps, audit } = setup();
    const r = await screenInboundMail({ ...clean, body: `Zmiana rachunku, nowy numer ${BAD_IBAN}. Pilne.` }, 'corr-1', deps);
    expect(r.status).toBe('quarantined');
    expect(r.verdict.escalate).toBe(true);
    expect(r.verdict.findings.map((f) => f.code)).toContain('iban_change');
    expect(audit.entries).toHaveLength(1);
    expect(audit.entries[0]?.action).toBe('mail.bec_quarantined');
    expect(audit.entries[0]?.meta).toMatchObject({ rule: 'bec_guard', subject_id: VENDOR_ID });
  });

  it('audyt bez PII: brak adresu i IBAN w meta/payload jawnie', async () => {
    const { deps, audit } = setup();
    await screenInboundMail({ ...clean, from: 'x@acme-faktury.pl', body: `Nowy rachunek ${BAD_IBAN}` }, 'corr-2', deps);
    const json = JSON.stringify(audit.entries);
    expect(json).not.toContain(BAD_IBAN);
    expect(json).not.toContain('x@acme-faktury.pl');
  });

  it('czysta poczta: przechodzi kwarantanne M1-T02 (propozycja), bez eskalacji i bez audytu BEC', async () => {
    const { deps, audit, llm } = setup();
    const r = await screenInboundMail(clean, 'corr-3', deps);
    expect(r.status).toBe('proposed');
    expect(llm.seen).toHaveLength(1);
    expect(audit.entries).toHaveLength(0);
  });

  it('eskalowana poczta nie trafia do modeli (zero wywolan pipeline)', async () => {
    const { deps, llm } = setup();
    await screenInboundMail({ ...clean, authenticationResults: undefined as unknown as string, from: 'a@evil.example' }, 'corr-4', deps);
    expect(llm.seen).toHaveLength(0);
  });
});
