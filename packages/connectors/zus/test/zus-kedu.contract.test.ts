// Fixture prologu KEDU: test/fixtures/kedu-prolog.xml (ZUS EWD We/Wy v2.25, odczyt 2026-12-12).
// Brak testow HTTP (429/5xx/retry): konektor plikowy nie wykonuje zadnych wywolan sieciowych (ADR 0035).
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  API_VERSION,
  KEDU_NAMESPACE,
  ZusKeduFileConnector,
  buildKeduDra,
  connectorManifest,
  formatKwota,
  xmlEscape,
  type ZusKeduPayload,
} from '../src/index.js';

const here = dirname(fileURLToPath(import.meta.url));
const prolog = readFileSync(join(here, 'fixtures', 'kedu-prolog.xml'), 'utf8');

// 5260250274 to poprawny NIP (suma kontrolna), uzyty jako dane testowe.
const payload: ZusKeduPayload = {
  termCode: '1',
  declarationNo: '01',
  payer: { nip: '5260250274', regon: '012345678', shortName: 'Firma Testowa & Syn' },
  insuredCount: 7,
  accidentRateBp: 167,
  pensionMinor: 123456,
  disabilityMinor: 50,
};

describe('KEDU DRA: generator', () => {
  it('prolog i przestrzen nazw zgodne z fixture ze specyfikacji', () => {
    const { xml } = buildKeduDra('2026-11', payload);
    expect(API_VERSION).toBe('KEDU_5_6');
    expect(prolog).toContain(`xmlns="${KEDU_NAMESPACE}"`);
    expect(xml.startsWith('<?xml version="1.0" encoding="UTF-8"?>\n<KEDU wersja_schematu="1"')).toBe(true);
    expect(xml).toContain(`xmlns="${KEDU_NAMESPACE}"`);
    expect(xml).toContain('xsi:schemaLocation="http://www.zus.pl/2024/KEDU_5_6 kedu_5_6.xsd"');
  });

  it('kolejnosc elementow jak w t_KEDU/t_DRA i format kwot', () => {
    const { xml } = buildKeduDra('2026-11', payload);
    const order = ['<naglowek.KEDU>', '<ZUSDRA id_dokumentu="', '<I>', '<II>', '<III>', '<IV>', '</ZUSDRA>'];
    const idx = order.map((t) => xml.indexOf(t));
    expect([...idx].sort((a, b) => a - b)).toEqual(idx);
    expect(idx.every((i) => i >= 0)).toBe(true);
    expect(xml).toContain('<p2>2026-11</p2>');
    expect(xml).toContain('<p1>1234.56</p1>');
    expect(xml).toContain('<p2>0.50</p2>');
    expect(xml).toContain('<p3>1235.06</p3>');
    expect(xml).toContain('<p3>1.67</p3>');
  });

  it('escapuje znaki XML i jest dobrze uformowany (balans znacznikow)', () => {
    const { xml } = buildKeduDra('2026-11', payload);
    expect(xml).toContain('Firma Testowa &amp; Syn');
    expect(xmlEscape('<a "b">')).toBe('&lt;a &quot;b&quot;&gt;');
    // Pomijamy deklaracje `<?xml ... ?>` (zawiera znaki >); liczba otwierajacych i zamykajacych znacznikow
    // elementow musi sie zgadzac (dobrze uformowany plik).
    const body = xml.split('\n').filter((l) => !l.startsWith('<?xml')).join('\n');
    const open = (body.match(/<[A-Za-z][^>]*>/g) ?? []).length;
    const close = (body.match(/<\/[A-Za-z0-9.]+>/g) ?? []).length;
    expect(open).toBe(close);
  });

  it('deterministyczny: ten sam okres i tresc = identyczny plik', () => {
    const a = buildKeduDra('2026-11', payload);
    const b = buildKeduDra('2026-11', { ...payload });
    expect(a).toEqual(b);
    expect(buildKeduDra('2026-12', payload).xml).not.toBe(a.xml);
  });

  it('formatKwota', () => {
    expect(formatKwota(0)).toBe('0.00');
    expect(formatKwota(5)).toBe('0.05');
    expect(formatKwota(99_999_999_999)).toBe('999999999.99');
  });
});

describe('ZusKeduFileConnector (draft, bez sieci)', () => {
  it('jest out/draft; szkic idempotentny (dwa razy to samo = jeden plik)', async () => {
    const c = new ZusKeduFileConnector();
    expect([c.direction, c.mode]).toEqual(['out', 'draft']);
    const a = await c.prepareFiling('2026-11', payload);
    const b = await c.prepareFiling('2026-11', payload);
    expect(a.draftId).toBe(b.draftId);
    expect([a.reused, b.reused]).toEqual([false, true]);
    expect(c.files.size).toBe(1);
    expect(a.file.fileName).toMatch(/^KEDU_DRA_202611_[0-9a-f]{8}\.xml$/);
  });

  it('odrzuca PESEL/nieznane pola, zly NIP, zly okres, zle kwoty', async () => {
    const c = new ZusKeduFileConnector();
    const bad = (p: unknown, period = '2026-11') => c.prepareFiling(period, p).catch((e: unknown) => e);
    expect(await bad({ ...payload, pesel: '00000000000' })).toMatchObject({ code: 'INVALID_PAYLOAD' });
    expect(await bad({ ...payload, payer: { ...payload.payer, nip: '5260250275' } })).toMatchObject({ code: 'INVALID_PAYLOAD' });
    expect(await bad({ ...payload, pensionMinor: 100_000_000_000 })).toMatchObject({ code: 'INVALID_PAYLOAD' });
    expect(await bad({ ...payload, insuredCount: -1 })).toMatchObject({ code: 'INVALID_PAYLOAD' });
    expect(await bad(payload, '2026-13')).toMatchObject({ code: 'INVALID_PERIOD' });
  });

  it('submit: bez zatwierdzenia odmowa; z zatwierdzeniem idempotentny, receipt oznaczony jako reczny', async () => {
    const c = new ZusKeduFileConnector();
    const d = await c.prepareFiling('2026-11', payload);
    await expect(c.submit(d.draftId, null)).rejects.toMatchObject({ code: 'NOT_APPROVED' });
    await expect(c.submit('nieznany', 'p1')).rejects.toMatchObject({ code: 'UNKNOWN_DRAFT' });
    const r1 = await c.submit(d.draftId, 'p1');
    const r2 = await c.submit(d.draftId, 'p1');
    expect(r1.receiptRef).toMatch(/^MANUAL-UPLOAD-/);
    expect([r1.reused, r2.reused]).toEqual([false, true]);
    expect(c.handovers.size).toBe(1);
  });

  it('plik nie zawiera sekretow ani danych osobowych ubezpieczonych', async () => {
    const d = await new ZusKeduFileConnector().prepareFiling('2026-11', payload);
    expect(d.file.xml).not.toMatch(/pesel|password|token|authorization/i);
  });

  it('manifest', () => {
    expect(connectorManifest).toMatchObject({ key: 'zus', direction: 'out', flag: 'ACOS_ZUS_ENABLED', modes: ['draft'], apiVersion: 'KEDU_5_6' });
  });
});
