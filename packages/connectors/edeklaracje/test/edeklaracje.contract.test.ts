// Fixture'y odpowiedzi bramki wg dokumentacji "Specyfikacja WE-WY e-Deklaracje v2.4",
// https://www.podatki.gov.pl/e-deklaracje/dokumentacja-it/ (odczyt 2026-12-12). Wywolania HTTP sa skryptowane
// w tescie (bez sieci). Status: zbudowany wg dokumentacji, niezweryfikowany na zywo.
import { describe, expect, it } from 'vitest';
import type { HttpRequest, HttpResponse, HttpTransport } from '@acos/connector-sdk';
import {
  API_VERSION,
  EdeklaracjaError,
  EdeklaracjaGateError,
  HttpEdeklaracjaConnector,
  classifyStatus,
  connectorManifest,
  parseGateResponse,
  type HttpEdeklaracjaOptions,
} from '../src/index.js';

const SOAP = (inner: string) =>
  `<?xml version="1.0" encoding="UTF-8"?><soapenv:Envelope xmlns:soapenv="http://schemas.xmlsoap.org/soap/envelope/"><soapenv:Body>${inner}</soapenv:Body></soapenv:Envelope>`;
const REF = '40cf32ef75d875aed13300041abe21e2';
const SENT = SOAP(`<sendUnsignDocumentResponse xmlns="https://bramka.e-deklaracje.mf.gov.pl/xsd"><refId>${REF}</refId><status>301</status><statusOpis>Dokument w trakcie przetwarzania</statusOpis></sendUnsignDocumentResponse>`);
const UPO_OK = SOAP(`<requestUPOResponse xmlns="https://bramka.e-deklaracje.mf.gov.pl/xsd"><refId>${REF}</refId><status>200</status><statusOpis>Przetwarzanie dokumentu zakonczone poprawnie, pobierz UPO</statusOpis><upo><![CDATA[<Potwierdzenie>UPO</Potwierdzenie>]]></upo></requestUPOResponse>`);
const UPO_PENDING = SOAP(`<requestUPOResponse xmlns="https://bramka.e-deklaracje.mf.gov.pl/xsd"><refId>${REF}</refId><status>301</status><statusOpis>Dokument w trakcie przetwarzania</statusOpis></requestUPOResponse>`);
const REJECTED = SOAP(`<sendUnsignDocumentResponse xmlns="https://bramka.e-deklaracje.mf.gov.pl/xsd"><refId>${REF}</refId><status>419</status><statusOpis>Bledy w dokumencie</statusOpis></sendUnsignDocumentResponse>`);

const DOC = '<?xml version="1.0"?><Deklaracja xmlns="http://crd.gov.pl/wzor/x"><Naglowek/><DaneAutoryzujace>x</DaneAutoryzujace></Deklaracja>';
const payload = { form: 'VAT-UE', xml: DOC };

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
const ok = (body: string): HttpResponse => ({ status: 200, headers: {}, body });
const mk = (script: Array<HttpResponse | Error>, extra: Partial<HttpEdeklaracjaOptions> = {}) => {
  const t = new Scripted(script);
  const c = new HttpEdeklaracjaConnector({
    transport: t,
    mode: 'execute',
    gates: { executeAllowed: true },
    decisionRef: 'dec-1',
    signing: { kind: 'authData' },
    sleep: async () => {},
    ...extra,
  });
  return { t, c };
};

describe('e-Deklaracje: parser i klasyfikacja', () => {
  it('parsuje refId, status, UPO z CDATA', () => {
    const r = parseGateResponse(UPO_OK);
    expect(r).toMatchObject({ refId: REF, status: 200, upo: '<Potwierdzenie>UPO</Potwierdzenie>' });
  });
  it('klasyfikuje statusy', () => {
    expect(classifyStatus(200)).toBe('accepted');
    expect(classifyStatus(301)).toBe('pending');
    expect(classifyStatus(419)).toBe('rejected');
    expect(classifyStatus(101)).toBe('resend');
  });
  it('manifest i wersja API', () => {
    expect(connectorManifest).toMatchObject({ key: 'edeklaracje', direction: 'out', flag: 'ACOS_EDEKLARACJE_ENABLED' });
    expect(connectorManifest.apiVersion).toBe(API_VERSION);
  });
});

describe('e-Deklaracje: wysylka', () => {
  it('sukces: sendUnsignDocument, numer referencyjny, brak sekretow w zadaniu', async () => {
    const { t, c } = mk([ok(SENT)]);
    const d = await c.prepareFiling('2026-11', payload);
    const r = await c.submit(d.draftId, 'jan');
    expect(r).toMatchObject({ receiptRef: REF, reused: false });
    expect(t.seen).toHaveLength(1);
    expect(t.seen[0]?.path).toBe('/uslugi/dokumenty');
    expect(t.seen[0]?.headers?.soapaction).toBe('urn:sendUnsignDocument');
    expect(JSON.stringify(t.seen)).not.toMatch(/authorization|secret|password/i);
  });
  it('idempotencja: drugie submit nie wysyla ponownie', async () => {
    const { t, c } = mk([ok(SENT)]);
    const d = await c.prepareFiling('2026-11', payload);
    await c.submit(d.draftId, 'jan');
    const r2 = await c.submit(d.draftId, 'jan');
    expect(r2.reused).toBe(true);
    expect(t.seen).toHaveLength(1);
  });
  it('bez akceptacji i w trybie draft nic nie wychodzi', async () => {
    const { t, c } = mk([]);
    const d = await c.prepareFiling('2026-11', payload);
    await expect(c.submit(d.draftId, null)).rejects.toBeInstanceOf(EdeklaracjaError);
    const dr = new HttpEdeklaracjaConnector({ transport: t, mode: 'draft', signing: { kind: 'authData' } });
    const d2 = await dr.prepareFiling('2026-11', payload);
    await expect(dr.submit(d2.draftId, 'jan')).rejects.toMatchObject({ code: 'MODE_DRAFT' });
    expect(t.seen).toHaveLength(0);
  });
  it('execute bez gate lub bez decisionRef jest odrzucone', async () => {
    const t = new Scripted([]);
    expect(() => new HttpEdeklaracjaConnector({ transport: t, mode: 'execute', signing: { kind: 'authData' } })).toThrow();
    const c = new HttpEdeklaracjaConnector({ transport: t, mode: 'execute', gates: { executeAllowed: true }, signing: { kind: 'authData' } });
    const d = await c.prepareFiling('2026-11', payload);
    await expect(c.submit(d.draftId, 'jan')).rejects.toMatchObject({ code: 'NO_DECISION_REF' });
  });
  it('walidacja: zly okres, brak DaneAutoryzujace', async () => {
    const { c } = mk([]);
    await expect(c.prepareFiling('2026-13', payload)).rejects.toMatchObject({ code: 'INVALID_PERIOD' });
    await expect(c.prepareFiling('2026-11', { form: 'VAT-UE', xml: '<Deklaracja><Naglowek/></Deklaracja>' })).rejects.toMatchObject({ code: 'INVALID_PAYLOAD' });
  });
  it('status 4xx bramki = odrzucenie, mozna zlozyc poprawiony dokument', async () => {
    const { t, c } = mk([ok(REJECTED), ok(SENT)]);
    const d = await c.prepareFiling('2026-11', payload);
    await expect(c.submit(d.draftId, 'jan')).rejects.toMatchObject({ code: 'REJECTED', status: 419 });
    expect((await c.submit(d.draftId, 'jan')).receiptRef).toBe(REF);
    expect(t.seen).toHaveLength(2);
  });
  it('HTTP 4xx mapowany na Actionable Error, 429 bez ponowienia wysylki', async () => {
    const { t, c } = mk([{ status: 429, headers: { 'retry-after': '3' }, body: '' }]);
    const d = await c.prepareFiling('2026-11', payload);
    await expect(c.submit(d.draftId, 'jan')).rejects.toBeInstanceOf(Error);
    expect(t.seen).toHaveLength(1);
  });
  it('5xx i timeout przy wysylce: wynik nieznany, brak automatycznego powtorzenia, blokada ponowienia', async () => {
    const { t, c } = mk([{ status: 503, headers: {}, body: '' }]);
    const d = await c.prepareFiling('2026-11', payload);
    await expect(c.submit(d.draftId, 'jan')).rejects.toMatchObject({ code: 'OUTCOME_UNKNOWN' });
    await expect(c.submit(d.draftId, 'jan')).rejects.toBeInstanceOf(EdeklaracjaGateError);
    expect(t.seen).toHaveLength(1);
    const x = mk([new Error('timeout')]);
    const d2 = await x.c.prepareFiling('2026-11', payload);
    await expect(x.c.submit(d2.draftId, 'jan')).rejects.toMatchObject({ code: 'OUTCOME_UNKNOWN' });
  });
});

describe('e-Deklaracje: UPO', () => {
  it('retry 5xx dla requestUPO, potem UPO i cache w rejestrze', async () => {
    const { t, c } = mk([ok(SENT), { status: 503, headers: {}, body: '' }, ok(UPO_OK)]);
    const d = await c.prepareFiling('2026-11', payload);
    await c.submit(d.draftId, 'jan');
    const u = await c.fetchUpo(d.draftId);
    expect(u).toMatchObject({ state: 'accepted', status: 200 });
    expect(t.seen).toHaveLength(3);
    expect((await c.fetchUpo(d.draftId)).upo).toContain('UPO');
    expect(t.seen).toHaveLength(3);
  });
  it('status 301 = pending', async () => {
    const { c } = mk([ok(SENT), ok(UPO_PENDING)]);
    const d = await c.prepareFiling('2026-11', payload);
    await c.submit(d.draftId, 'jan');
    expect((await c.fetchUpo(d.draftId)).state).toBe('pending');
  });
  it('tryb xades: sendDocument z podpisem ze signera', async () => {
    const { t, c } = mk([ok(SENT)], { signing: { kind: 'xades', signer: { sign: async () => new TextEncoder().encode('SIGNED') } } });
    const d = await c.prepareFiling('2026-11', { form: 'VAT-UE', xml: '<Deklaracja><Naglowek/></Deklaracja>' });
    await c.submit(d.draftId, 'jan');
    expect(t.seen[0]?.headers?.soapaction).toBe('urn:sendDocument');
    expect(t.seen[0]?.body).toContain(Buffer.from('SIGNED').toString('base64'));
  });
});
