import { createHash } from 'node:crypto';
import { isValidIban, normalizeIban } from './iban.js';

/**
 * Generator pliku PAIN.001.001.03 (ISO 20022 Customer Credit Transfer Initiation) do RECZNEGO wgrania w bankowosci.
 * Schemat: urn:iso:std:iso:20022:tech:xsd:pain.001.001.03 (https://www.iso20022.org/message_archive.page).
 * Konektor niczego nie wysyla do banku. Status: zbudowany wg dokumentacji, niezweryfikowany na zywo.
 */
export const PAIN001_NAMESPACE = 'urn:iso:std:iso:20022:tech:xsd:pain.001.001.03';
export const PAIN001_VERSION = 'pain.001.001.03';

export type Pain001Currency = 'PLN' | 'EUR';

export interface Pain001Payment {
  /** EndToEndId, 1-35 znakow (bez spacji skrajnych). */
  endToEndId: string;
  creditorName: string;
  creditorIban: string;
  amountMinor: bigint;
  currency: Pain001Currency;
  /** Tytul (Ustrd), max 140 znakow. */
  title: string;
}

export interface Pain001Input {
  /** MsgId, 1-35 znakow; stabilny dla tej samej paczki (idempotencja pliku). */
  messageId: string;
  /** Znacznik czasu utworzenia (ISO), przekazany z zewnatrz: generator jest czysty i deterministyczny. */
  createdAt: Date;
  initiatorName: string;
  debtorName: string;
  debtorIban: string;
  /** Data wykonania YYYY-MM-DD. */
  executionDate: string;
  payments: Pain001Payment[];
  /** BIC banku dluznika; brak = NOTPROVIDED. */
  debtorBic?: string;
}

export class Pain001Error extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'Pain001Error';
  }
}

export function escapeXml(s: string): string {
  return s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' })[c] ?? c);
}

/** Zawartosc pola tekstowego: bez znakow sterujacych, przyciete do limitu. */
function text(s: string, max: number): string {
  return escapeXml(s.replace(/[\u0000-\u001f\u007f]+/g, ' ').trim().slice(0, max));
}

function amount(minor: bigint): string {
  if (minor <= 0n) throw new Pain001Error('kwota musi byc dodatnia');
  const s = minor.toString().padStart(3, '0');
  return `${s.slice(0, -2)}.${s.slice(-2)}`;
}

function id35(s: string, what: string): string {
  const t = s.trim();
  if (t.length < 1 || t.length > 35) throw new Pain001Error(`${what}: 1-35 znakow`);
  return escapeXml(t);
}

export interface Pain001Result {
  xml: string;
  numberOfTransactions: number;
  /** Suma kontrolna (CtrlSum) w groszach. */
  controlSumMinor: bigint;
  /** SHA-256 pliku (do rejestru artefaktow). */
  sha256: string;
}

export function generatePain001(input: Pain001Input): Pain001Result {
  if (input.payments.length === 0) throw new Pain001Error('paczka bez platnosci');
  if (!isValidIban(input.debtorIban)) throw new Pain001Error('niepoprawny IBAN dluznika');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(input.executionDate)) throw new Pain001Error('data wykonania: YYYY-MM-DD');
  const ids = new Set<string>();
  let sum = 0n;
  const tx = input.payments.map((p) => {
    if (!isValidIban(p.creditorIban)) throw new Pain001Error(`niepoprawny IBAN odbiorcy (${p.endToEndId})`);
    if (ids.has(p.endToEndId)) throw new Pain001Error(`zdublowany EndToEndId: ${p.endToEndId}`);
    ids.add(p.endToEndId);
    if (p.creditorName.trim().length === 0) throw new Pain001Error('brak nazwy odbiorcy');
    sum += p.amountMinor;
    return [
      '      <CdtTrfTxInf>',
      `        <PmtId><EndToEndId>${id35(p.endToEndId, 'EndToEndId')}</EndToEndId></PmtId>`,
      `        <Amt><InstdAmt Ccy="${p.currency}">${amount(p.amountMinor)}</InstdAmt></Amt>`,
      `        <Cdtr><Nm>${text(p.creditorName, 70)}</Nm></Cdtr>`,
      `        <CdtrAcct><Id><IBAN>${normalizeIban(p.creditorIban)}</IBAN></Id></CdtrAcct>`,
      `        <RmtInf><Ustrd>${text(p.title, 140)}</Ustrd></RmtInf>`,
      '      </CdtTrfTxInf>',
    ].join('\n');
  });
  const ctrl = amount(sum);
  const bic = input.debtorBic !== undefined && /^[A-Z0-9]{8}([A-Z0-9]{3})?$/.test(input.debtorBic) ? `<BIC>${input.debtorBic}</BIC>` : '<Othr><Id>NOTPROVIDED</Id></Othr>';
  const pmtInfId = `${input.messageId.trim()}-1`.slice(0, 35);
  const xml = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    `<Document xmlns="${PAIN001_NAMESPACE}">`,
    '  <CstmrCdtTrfInitn>',
    '    <GrpHdr>',
    `      <MsgId>${id35(input.messageId, 'MsgId')}</MsgId>`,
    `      <CreDtTm>${input.createdAt.toISOString().replace(/\.\d{3}Z$/, '')}</CreDtTm>`,
    `      <NbOfTxs>${tx.length}</NbOfTxs>`,
    `      <CtrlSum>${ctrl}</CtrlSum>`,
    `      <InitgPty><Nm>${text(input.initiatorName, 70)}</Nm></InitgPty>`,
    '    </GrpHdr>',
    '    <PmtInf>',
    `      <PmtInfId>${escapeXml(pmtInfId)}</PmtInfId>`,
    '      <PmtMtd>TRF</PmtMtd>',
    `      <NbOfTxs>${tx.length}</NbOfTxs>`,
    `      <CtrlSum>${ctrl}</CtrlSum>`,
    `      <ReqdExctnDt>${input.executionDate}</ReqdExctnDt>`,
    `      <Dbtr><Nm>${text(input.debtorName, 70)}</Nm></Dbtr>`,
    `      <DbtrAcct><Id><IBAN>${normalizeIban(input.debtorIban)}</IBAN></Id></DbtrAcct>`,
    `      <DbtrAgt><FinInstnId>${bic}</FinInstnId></DbtrAgt>`,
    '      <ChrgBr>SLEV</ChrgBr>',
    ...tx,
    '    </PmtInf>',
    '  </CstmrCdtTrfInitn>',
    '</Document>',
    '',
  ].join('\n');
  return { xml, numberOfTransactions: tx.length, controlSumMinor: sum, sha256: createHash('sha256').update(xml).digest('hex') };
}
