// Fixture'y odpowiedzi wg "Specyfikacja interfejsow JPK" v4.0,
// https://www.gov.pl/attachment/42a83710-5bf4-49e4-bf38-284c460d628c (odczyt 2026-12-12), oraz XSD JPK_V7M(3),
// https://crd.gov.pl/wzor/2025/12/19/14090/schemat.xsd (odczyt 2026-12-12). Bez sieci.
// Status: zbudowany wg dokumentacji, niezweryfikowany na zywo.
import { generateKeyPairSync } from 'node:crypto';
import { inflateRawSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import type { HttpRequest, HttpResponse, HttpTransport } from '@acos/connector-sdk';
import {
  HttpJpkConnector,
  JpkError,
  JpkPackageError,
  V7M3_NAMESPACE,
  buildJpkV7m3,
  connectorManifest,
  formatKwota,
  packageJpk,
  zipSingle,
  type HttpJpkOptions,
} from '../src/index.js';

const REF = 'd4fd41850323d2f6000000b013016327';
const INIT = JSON.stringify({
  ReferenceNumber: REF,
  TimeoutInSec: 3600,
  RequestToUploadFileList: [
    { BlobName: 'blob-1', FileName: 'x.zip.001.aes', Url: 'https://example.invalid/blob?sig=TEST', Method: 'PUT', HeaderList: [{ Key: 'Content-MD5', Value: 'AAAA' }, { Key: 'x-ms-blob-type', Value: 'BlockBlob' }] },
  ],
});
const STATUS_OK = JSON.stringify({ Code: 200, Description: 'Przetwarzanie dokumentu zakonczone poprawnie', Details: null, Upo: '<UPO/>', Timestamp: '2026-12-12T10:00:00Z' });
const STATUS_WAIT = JSON.stringify({ Code: 120, Description: 'Trwa przetwarzanie', Details: null, Upo: null, Timestamp: '2026-12-12T10:00:00Z' });
const ERR_170 = JSON.stringify({ Message: 'Duplikat', Code: 170, Errors: [], RequestId: 'r' });

const { publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
const pem = publicKey.export({ type: 'spki', format: 'pem' }).toString();

const taxpayer = { nip: '5260250274', fullName: 'Firma Testowa & Syn', email: 'test@example.invalid', officeCode: '1471', systemName: 'ACOS' };
const entries = [
  { docNo: 'FV/1/2026', counterpartyNip: '5260250274', counterpartyName: 'Klient A', issueDate: '2026-11-03', netMinor: 10000, vatMinor: 2300, side: 'sales' },
  { docNo: 'FV/2/2026', counterpartyNip: '5260250274', counterpartyName: 'Klient B', issueDate: '2026-11-04', netMinor: 20000, vatMinor: 1600, side: 'sales' },
  { docNo: 'ZK/9', counterpartyNip: '5260250274', counterpartyName: 'Dostawca', issueDate: '2026-11-05', netMinor: 5000, vatMinor: 1150, side: 'purchase' },
];
const NOW = new Date('2026-12-01T10:00:00Z');

class Scripted implements HttpTransport {
  readonly seen: HttpRequest[] = [];
  constructor(private readonly script: Array<HttpResponse | Error>) {}
  async request(req: HttpRequest): Promise<HttpResponse> {
    this.seen.push(req);
    const n = this.script.shift();
    if (!n) throw new Error('brak nagrania');
    if (n instanceof Error) throw n;
    return n;
  }
}
const ok = (body: string, status = 200): HttpResponse => ({ status, headers: {}, body });
const mk = (script: Array<HttpResponse | Error>, blob: number[] = [201], extra: Partial<HttpJpkOptions> = {}) => {
  const t = new Scripted(script);
  const puts: Array<{ url: string; headers: Record<string, string>; len: number }> = [];
  const signed: string[] = [];
  const c = new HttpJpkConnector({
    transport: t,
    uploader: {
      async put(url, headers, body) {
        puts.push({ url, headers, len: body.length });
        return { status: blob.shift() ?? 201, body: '', headers: {} };
      },
    },
    signer: { sign: async (x) => (signed.push(x), `<signed>${x}</signed>`) },
    mode: 'execute',
    gates: { executeAllowed: true },
    decisionRef: 'dec-1',
    taxpayer,
    mfPublicKeyPem: pem,
    sleep: async () => {},
    now: () => NOW,
    ...extra,
  });
  return { t, c, puts, signed };
};

describe('JPK_V7M(3): generator', () => {
  it('buduje Naglowek, Podmiot1, Ewidencje z licznikami i kwotami', () => {
    const { xml, salesCount, purchaseCount } = buildJpkV7m3('2026-11', { entries }, taxpayer, NOW);
    expect(salesCount).toBe(2);
    expect(purchaseCount).toBe(1);
    expect(xml).toContain(`xmlns="${V7M3_NAMESPACE}"`);
    expect(xml).toContain('<KodFormularza kodSystemowy="JPK_VAT (3)"'.replace('JPK_VAT (3)', 'JPK_V7M (3)'));
    expect(xml).toContain('<K_19>100.00</K_19><K_20>23.00</K_20>');
    expect(xml).toContain('<K_17>200.00</K_17><K_18>16.00</K_18>');
    expect(xml).toContain('<K_42>50.00</K_42><K_43>11.50</K_43>');
    expect(xml).toContain('<PodatekNalezny>39.00</PodatekNalezny>');
    expect(xml).toContain('<PodatekNaliczony>11.50</PodatekNaliczony>');
    expect(xml).toContain('Firma Testowa &amp; Syn');
    expect(xml).not.toContain('<Deklaracja');
  });
  it('odrzuca okres przed 2026-02, zla stawke i nieznane pola', () => {
    expect(() => buildJpkV7m3('2026-01', { entries }, taxpayer, NOW)).toThrow(JpkError);
    expect(() => buildJpkV7m3('2026-11', { entries: [{ ...entries[0], vatMinor: 777 }] }, taxpayer, NOW)).toThrow(/stawka/);
    expect(() => buildJpkV7m3('2026-11', { entries: [{ ...entries[0], extra: 1 }] }, taxpayer, NOW)).toThrow(JpkError);
  });
  it('formatKwota', () => {
    expect(formatKwota(5)).toBe('0.05');
    expect(formatKwota(-12345)).toBe('-123.45');
  });
});

describe('JPK: pakowanie', () => {
  it('ZIP zawiera plik, ktory da sie rozpakowac; metadane zgodne z danymi', () => {
    const zip = zipSingle('a.xml', Buffer.from('<a/>'));
    const nameLen = zip.readUInt16LE(26);
    const compLen = zip.readUInt32LE(18);
    expect(inflateRawSync(zip.subarray(30 + nameLen, 30 + nameLen + compLen)).toString()).toBe('<a/>');
    const p = packageJpk('JPK_V7M3_2026-11.xml', '<a/>', { mfPublicKeyPem: pem });
    expect(p.partName).toBe('JPK_V7M3_2026-11.xml.zip.001.aes');
    expect(p.part.length % 16).toBe(0);
    expect(Buffer.from(p.ivBase64, 'base64')).toHaveLength(16);
    expect(() => packageJpk('zly nazwa', '<a/>', { mfPublicKeyPem: pem })).toThrow(JpkPackageError);
  });
});

describe('JPK: bramka', () => {
  it('manifest', () => {
    expect(connectorManifest).toMatchObject({ key: 'jpk', direction: 'out', flag: 'ACOS_JPK_ENABLED' });
  });
  it('sukces: Init, PUT bloba, Finish; metadane podpisane przez signera', async () => {
    const { t, c, puts, signed } = mk([ok(INIT), ok('')]);
    const d = await c.prepareFiling('2026-11', { entries });
    const r = await c.submit(d.draftId, 'jan');
    expect(r).toMatchObject({ receiptRef: REF, reused: false });
    expect(t.seen.map((x) => x.path)).toEqual(['/api/Storage/InitUploadSigned', '/api/Storage/FinishUpload']);
    expect(t.seen[0]?.body).toContain('<signed>');
    expect(signed[0]).toContain('<DocumentType>JPK</DocumentType>');
    expect(puts[0]?.headers['x-ms-blob-type']).toBe('BlockBlob');
    expect(JSON.parse(t.seen[1]?.body ?? '{}')).toEqual({ ReferenceNumber: REF, AzureBlobNameList: ['blob-1'] });
    expect(JSON.stringify(t.seen)).not.toMatch(/authorization|password/i);
  });
  it('idempotencja: drugie submit nie wysyla ponownie', async () => {
    const { t, c } = mk([ok(INIT), ok('')]);
    const d = await c.prepareFiling('2026-11', { entries });
    await c.submit(d.draftId, 'jan');
    expect((await c.submit(d.draftId, 'jan')).reused).toBe(true);
    expect(t.seen).toHaveLength(2);
  });
  it('ten sam okres i tresc = ten sam szkic niezaleznie od czasu', async () => {
    const a = mk([]).c;
    const b = mk([], [], { now: () => new Date('2026-12-05T00:00:00Z') }).c;
    expect((await a.prepareFiling('2026-11', { entries })).draftId).toBe((await b.prepareFiling('2026-11', { entries })).draftId);
  });
  it('bez akceptacji, w trybie draft i bez decisionRef nic nie wychodzi', async () => {
    const { t, c } = mk([]);
    const d = await c.prepareFiling('2026-11', { entries });
    await expect(c.submit(d.draftId, null)).rejects.toMatchObject({ code: 'NOT_APPROVED' });
    const dr = mk([], [], { mode: 'draft', gates: {} });
    const d2 = await dr.c.prepareFiling('2026-11', { entries });
    await expect(dr.c.submit(d2.draftId, 'jan')).rejects.toMatchObject({ code: 'MODE_DRAFT' });
    const nd = mk([], [], { decisionRef: '' });
    const d3 = await nd.c.prepareFiling('2026-11', { entries });
    await expect(nd.c.submit(d3.draftId, 'jan')).rejects.toMatchObject({ code: 'NO_DECISION_REF' });
    expect(t.seen.length + dr.t.seen.length + nd.t.seen.length).toBe(0);
  });
  it('400 (np. kod 170 duplikat) = odrzucenie bez dalszych krokow', async () => {
    const { t, c, puts } = mk([ok(ERR_170, 400)]);
    const d = await c.prepareFiling('2026-11', { entries });
    await expect(c.submit(d.draftId, 'jan')).rejects.toMatchObject({ code: 'REJECTED', status: 400 });
    expect(t.seen).toHaveLength(1);
    expect(puts).toHaveLength(0);
  });
  it('429 mapowany na Actionable Error, bez ponowienia', async () => {
    const { t, c } = mk([{ status: 429, headers: { 'retry-after': '3' }, body: '' }]);
    const d = await c.prepareFiling('2026-11', { entries });
    await expect(c.submit(d.draftId, 'jan')).rejects.toBeInstanceOf(Error);
    expect(t.seen).toHaveLength(1);
  });
  it('5xx przy Init: wynik nieznany, brak ponowienia, blokada', async () => {
    const { t, c } = mk([ok('', 503)]);
    const d = await c.prepareFiling('2026-11', { entries });
    await expect(c.submit(d.draftId, 'jan')).rejects.toMatchObject({ code: 'OUTCOME_UNKNOWN' });
    await expect(c.submit(d.draftId, 'jan')).rejects.toMatchObject({ code: 'OUTCOME_UNKNOWN' });
    expect(t.seen).toHaveLength(1);
  });
  it('PUT bloba: retry 5xx (idempotentny)', async () => {
    const { c, puts } = mk([ok(INIT), ok('')], [503, 201]);
    const d = await c.prepareFiling('2026-11', { entries });
    await c.submit(d.draftId, 'jan');
    expect(puts).toHaveLength(2);
  });
  it('Status: retry 5xx, pending, potem UPO i cache', async () => {
    const { t, c } = mk([ok(INIT), ok(''), ok('', 503), ok(STATUS_WAIT), ok(STATUS_OK)]);
    const d = await c.prepareFiling('2026-11', { entries });
    await c.submit(d.draftId, 'jan');
    expect((await c.fetchUpo(d.draftId)).state).toBe('pending');
    const u = await c.fetchUpo(d.draftId);
    expect(u).toMatchObject({ state: 'accepted', upo: '<UPO/>' });
    const n = t.seen.length;
    await c.fetchUpo(d.draftId);
    expect(t.seen).toHaveLength(n);
  });
});
