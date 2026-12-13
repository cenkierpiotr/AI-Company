// Struktura wg ISO 20022 pain.001.001.03 (https://www.iso20022.org/message_archive.page, odczyt 2026-12-12).
import { describe, expect, it } from 'vitest';
import { Pain001Error, PAIN001_NAMESPACE, connectorManifest, generatePain001, isValidIban, type Pain001Input } from '../src/index.js';

const base = (): Pain001Input => ({
  messageId: 'MSG-2026-12-12-01',
  createdAt: new Date('2026-12-12T09:30:00.123Z'),
  initiatorName: 'Firma & Syn',
  debtorName: 'Firma & Syn Sp. z o.o.',
  debtorIban: '61109010140000071219812874',
  executionDate: '2026-12-14',
  payments: [
    { endToEndId: 'FV-1', creditorName: 'Odbiorca <A>', creditorIban: 'DE89370400440532013000', amountMinor: 12345n, currency: 'EUR', title: 'Faktura 1' },
    { endToEndId: 'FV-2', creditorName: 'Drugi', creditorIban: 'PL61109010140000071219812874', amountMinor: 5n, currency: 'PLN', title: 'Faktura 2' },
  ],
});

describe('PAIN.001.001.03', () => {
  it('generuje strukture, sume kontrolna i escapuje XML', () => {
    const r = generatePain001(base());
    expect(r.numberOfTransactions).toBe(2);
    expect(r.controlSumMinor).toBe(12350n);
    expect(r.xml).toContain(`<Document xmlns="${PAIN001_NAMESPACE}">`);
    expect(r.xml).toContain('<CtrlSum>123.50</CtrlSum>');
    expect(r.xml).toContain('<NbOfTxs>2</NbOfTxs>');
    expect(r.xml).toContain('<CreDtTm>2026-12-12T09:30:00</CreDtTm>');
    expect(r.xml).toContain('<IBAN>PL61109010140000071219812874</IBAN>');
    expect(r.xml).toContain('<InstdAmt Ccy="PLN">0.05</InstdAmt>');
    expect(r.xml).toContain('Odbiorca &lt;A&gt;');
    expect(r.xml).toContain('Firma &amp; Syn');
    expect(r.xml).not.toContain('Odbiorca <A>');
  });
  it('jest deterministyczny (ten sam wejsciowy = ten sam skrot)', () => {
    expect(generatePain001(base()).sha256).toBe(generatePain001(base()).sha256);
  });
  it('odrzuca zly IBAN, duplikat EndToEndId, pusta paczke, zla kwote', () => {
    const bad = base();
    bad.payments[0]!.creditorIban = 'DE00370400440532013000';
    expect(() => generatePain001(bad)).toThrow(Pain001Error);
    const dup = base();
    dup.payments[1]!.endToEndId = 'FV-1';
    expect(() => generatePain001(dup)).toThrow(/zdublowany/);
    expect(() => generatePain001({ ...base(), payments: [] })).toThrow(/bez platnosci/);
    const zero = base();
    zero.payments[0]!.amountMinor = 0n;
    expect(() => generatePain001(zero)).toThrow(/dodatnia/);
  });
  it('wstrzykniecie XML w tytule jest zneutralizowane', () => {
    const inj = base();
    inj.payments[0]!.title = '</Ustrd><Evil/>';
    expect(generatePain001(inj).xml).not.toContain('<Evil/>');
  });
  it('IBAN mod97', () => {
    expect(isValidIban('DE89 3704 0044 0532 0130 00')).toBe(true);
    expect(isValidIban('DE89370400440532013001')).toBe(false);
  });
  it('manifest: out/draft', () => {
    expect(connectorManifest).toMatchObject({ key: 'bank-draft', direction: 'out', modes: ['draft'], flag: 'ACOS_BANK_DRAFT_ENABLED' });
  });
});
