// Test kontraktowy HttpKsefWriteTransport. Przyklady odpowiedzi wg dokumentacji KSeF 2.0:
// https://github.com/CIRFMF/ksef-docs/blob/main/sesja-interaktywna.md i
// https://github.com/CIRFMF/ksef-docs/blob/main/faktury/sesje/sesja-sprawdzenie-stanu-i-pobranie-upo.md (odczyt 2026-12-12).
// Brak kont testowych: zadnego zadania do realnej uslugi.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { ConnectorApiError, type HttpRequest, type HttpResponse } from '@acos/connector-sdk';
import {
  checkFa3Structure,
  connectorManifest,
  FA3_NAMESPACE,
  HttpKsefWriteTransport,
  KSEF_WRITE_API_VERSION,
  KsefWriteError,
  sha256Base64,
  type KsefAuthedRequester,
  type KsefSessionCrypto,
} from '../src/index.js';

const XML = `<?xml version="1.0" encoding="UTF-8"?><Faktura xmlns="${FA3_NAMESPACE}"><Naglowek><KodFormularza kodSystemowy="FA (3)" wersjaSchemy="1-0E">FA</KodFormularza></Naglowek><Podmiot1/><Podmiot2/><Fa><P_1>2026-12-01</P_1><P_2>FV/1/2026</P_2></Fa></Faktura>`;
const ok = (o: unknown, status = 200): HttpResponse => ({ status, headers: {}, body: typeof o === 'string' ? o : JSON.stringify(o) });
const UPO = '<Potwierdzenie>upo</Potwierdzenie>';

const crypto: KsefSessionCrypto = {
  encryption: { encryptedSymmetricKey: 'KEY', initializationVector: 'IV' },
  encryptInvoice: () => ({ invoiceHash: 'h', invoiceSize: 1, encryptedInvoiceHash: 'eh', encryptedInvoiceSize: 2, encryptedInvoiceContent: 'c' }),
};

type Handler = HttpResponse | ((r: HttpRequest) => HttpResponse);
function server(routes: Record<string, Handler[]>) {
  const calls: HttpRequest[] = [];
  const requester: KsefAuthedRequester = {
    async request(req) {
      calls.push(req);
      const q = routes[`${req.method} ${req.path}`];
      const h = q && (q.length > 1 ? q.shift() : q[0]);
      if (!h) throw new Error(`brak trasy ${req.method} ${req.path}`);
      return typeof h === 'function' ? h(req) : h;
    },
  };
  return { requester, calls };
}
const happy = (): Record<string, Handler[]> => ({
  'POST /sessions/online': [ok({ referenceNumber: 'S1', validUntil: 'x' }, 201)],
  'POST /sessions/online/S1/invoices': [ok({ referenceNumber: 'I1' }, 202)],
  'GET /sessions/S1/invoices/I1': [ok({ status: { code: 150 } }), ok({ status: { code: 200 }, ksefNumber: 'KSEF-1' })],
  'GET /sessions/S1/invoices/I1/upo': [ok(UPO)],
  'POST /sessions/online/S1/close': [ok('', 204)],
});
function mk(routes: Record<string, Handler[]>, extra: Partial<ConstructorParameters<typeof HttpKsefWriteTransport>[0]> = {}) {
  const s = server(routes);
  const sleeps: number[] = [];
  const t = new HttpKsefWriteTransport({
    requesterFor: () => s.requester,
    newCrypto: async () => crypto,
    sleep: async (ms) => void sleeps.push(ms),
    ...extra,
  });
  return { t, ...s, sleeps };
}

describe('HttpKsefWriteTransport', () => {
  it('sukces: sesja, wysylka, odpytanie statusu, UPO, zamkniecie sesji', async () => {
    const { t, calls } = mk(happy());
    const r = await t.submit('tok', XML, 'k1');
    expect(r).toEqual({ ksefNumber: 'KSEF-1', upoXml: UPO, reused: false });
    expect(calls.map((c) => `${c.method} ${c.path}`)).toEqual([
      'POST /sessions/online',
      'POST /sessions/online/S1/invoices',
      'GET /sessions/S1/invoices/I1',
      'GET /sessions/S1/invoices/I1',
      'GET /sessions/S1/invoices/I1/upo',
      'POST /sessions/online/S1/close',
    ]);
    const open = JSON.parse(calls[0]!.body!) as { formCode: { systemCode: string } };
    expect(open.formCode.systemCode).toBe('FA (3)');
  });

  it('dryf wersji: kazde zadanie niesie x-error-format, stala wersji API i link w manifescie', async () => {
    const { t, calls } = mk(happy());
    await t.submit('tok', XML, 'k1');
    expect(calls.every((c) => c.headers?.['x-error-format'] === 'problem-details')).toBe(true);
    expect(KSEF_WRITE_API_VERSION).toBe('2.11.0');
    expect(connectorManifest).toMatchObject({ key: 'ksef-write', direction: 'out', flag: 'ACOS_KSEF_WRITE_ENABLED', apiVersion: KSEF_WRITE_API_VERSION });
  });

  it('idempotencja: dwa razy ten sam klucz = jedna wysylka', async () => {
    const { t, calls } = mk(happy());
    const a = await t.submit('tok', XML, 'k1');
    const n = calls.length;
    const b = await t.submit('tok', XML, 'k1');
    expect(b.reused).toBe(true);
    expect(b.ksefNumber).toBe(a.ksefNumber);
    expect(calls.length).toBe(n);
  });

  it('duplikat (440): zwraca numer oryginalu i UPO oryginalu, reused=true', async () => {
    const r = happy();
    r['GET /sessions/S1/invoices/I1'] = [ok({ status: { code: 440, extensions: { originalKsefNumber: 'ORIG', originalSessionReferenceNumber: 'S0' } } })];
    r['GET /sessions/S0/invoices/ksef/ORIG/upo'] = [ok(UPO)];
    const { t } = mk(r);
    expect(await t.submit('tok', XML, 'k2')).toEqual({ ksefNumber: 'ORIG', upoXml: UPO, reused: true });
  });

  it('odrzucenie faktury (np. 450) = REJECTED, sesja i tak zamknieta', async () => {
    const r = happy();
    r['GET /sessions/S1/invoices/I1'] = [ok({ status: { code: 450, description: 'Bledny podpis' } })];
    const { t, calls } = mk(r);
    await expect(t.submit('tok', XML, 'k3')).rejects.toMatchObject({ code: 'REJECTED' });
    expect(calls.at(-1)?.path).toBe('/sessions/online/S1/close');
  });

  it('przetwarzanie bez konca = PROCESSING_TIMEOUT po maxPolls', async () => {
    const r = happy();
    r['GET /sessions/S1/invoices/I1'] = [ok({ status: { code: 150 } })];
    const { t, sleeps } = mk(r, { maxPolls: 3, pollMs: 7 });
    await expect(t.submit('tok', XML, 'k4')).rejects.toMatchObject({ code: 'PROCESSING_TIMEOUT' });
    expect(sleeps).toEqual([7, 7, 7]);
  });

  it('401 przy otwarciu sesji mapowane przez mapHttpError (UNAUTHENTICATED), bez retry', async () => {
    const r = happy();
    r['POST /sessions/online'] = [ok({ title: 'Unauthorized' }, 401)];
    const { t, calls } = mk(r);
    const e = await t.submit('tok', XML, 'k5').catch((x: unknown) => x);
    expect(e).toBeInstanceOf(ConnectorApiError);
    expect((e as ConnectorApiError).actionable.code).toBe('UNAUTHENTICATED');
    expect(calls.length).toBe(1);
  });

  it('429 z Retry-After przy wysylce: retry po czasie z naglowka (zapis idempotentny po skrocie pliku)', async () => {
    const r = happy();
    r['POST /sessions/online/S1/invoices'] = [{ status: 429, headers: { 'retry-after': '2' }, body: '{}' }, ok({ referenceNumber: 'I1' }, 202)];
    const { t, sleeps } = mk(r);
    expect((await t.submit('tok', XML, 'k6')).ksefNumber).toBe('KSEF-1');
    expect(sleeps).toContain(2000);
  });

  it('5xx przy statusie: retry; 5xx przy otwarciu sesji: brak retry (nieidempotentne)', async () => {
    const r = happy();
    r['GET /sessions/S1/invoices/I1'] = [ok({}, 503), ok({ status: { code: 200 }, ksefNumber: 'KSEF-1' })];
    const a = mk(r);
    expect((await a.t.submit('tok', XML, 'k7')).ksefNumber).toBe('KSEF-1');

    const r2 = happy();
    r2['POST /sessions/online'] = [ok({}, 503)];
    const b = mk(r2);
    await expect(b.t.submit('tok', XML, 'k8')).rejects.toBeInstanceOf(ConnectorApiError);
    expect(b.calls.length).toBe(1);
  });

  it('odpowiedz niezgodna ze schematem = blad, nie niezdefiniowane zachowanie', async () => {
    const r = happy();
    r['POST /sessions/online'] = [ok({ foo: 1 })];
    const { t } = mk(r);
    await expect(t.submit('tok', XML, 'k9')).rejects.toBeInstanceOf(ConnectorApiError);
  });

  it('pusty token = NO_TOKEN, zero zadan', async () => {
    const { t, calls } = mk(happy());
    await expect(t.submit('', XML, 'k10')).rejects.toBeInstanceOf(KsefWriteError);
    expect(calls.length).toBe(0);
  });

  it('korekta techniczna: hashOfCorrectedInvoice i offlineMode w tresci, bez offlineMode odrzucona', async () => {
    const h = sha256Base64(XML);
    const a = mk(happy(), { offlineMode: true, hashOfCorrectedInvoice: h });
    await a.t.submit('tok', XML, 'k11');
    const sent = JSON.parse(a.calls[1]!.body!) as Record<string, unknown>;
    expect(sent['offlineMode']).toBe(true);
    expect(sent['hashOfCorrectedInvoice']).toBe(h);
    const b = mk(happy(), { hashOfCorrectedInvoice: h });
    await expect(b.t.submit('tok', XML, 'k12')).rejects.toMatchObject({ code: 'REJECTED' });
    expect(b.calls.length).toBe(0);
  });

  it('zla struktura FA(3) odrzucona przed otwarciem sesji', async () => {
    const { t, calls } = mk(happy());
    await expect(t.submit('tok', '<f/>', 'k13')).rejects.toMatchObject({ code: 'REJECTED' });
    expect(calls.length).toBe(0);
  });

  it('brak tokenu i tresci faktury w zadaniach poza zaszyfrowanym polem', async () => {
    const { t, calls } = mk(happy());
    await t.submit('SEKRET-TOKEN', XML, 'k14');
    const all = JSON.stringify(calls);
    expect(all).not.toContain('SEKRET-TOKEN');
    expect(all).not.toContain('FV/1/2026');
  });
});

describe('checkFa3Structure', () => {
  it('akceptuje minimalna fakture FA(3)', () => expect(checkFa3Structure(XML)).toEqual({ ok: true, problems: [] }));
  it('odrzuca DOCTYPE/ENTITY i zla przestrzen nazw', () => {
    expect(checkFa3Structure(`<!DOCTYPE x>${XML}`).ok).toBe(false);
    expect(checkFa3Structure(XML.replace(FA3_NAMESPACE, 'urn:x')).ok).toBe(false);
  });
  it('odrzuca fakture ponad 1 MB', () => {
    expect(checkFa3Structure(XML.replace('<Podmiot1/>', `<Podmiot1>${'a'.repeat(1_000_001)}</Podmiot1>`)).problems).toContain('faktura przekracza 1 MB');
  });
  it('XSD FA(3) z dokumentacji dolaczony jako fixture i zgodny z przestrzenia nazw', () => {
    const xsd = readFileSync(new URL('./fixtures/schemat_FA3_v1-0E.xsd', import.meta.url), 'utf8');
    expect(xsd).toContain(`targetNamespace="${FA3_NAMESPACE}"`);
  });
});
