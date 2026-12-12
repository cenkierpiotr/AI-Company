import { inflateRawSync } from 'node:zlib';
import type { Cell } from './csv.js';

// Minimalny czytnik XLSX (pierwszy arkusz) bez zewnetrznych zaleznosci: ZIP + XML. Tylko odczyt.
const MAX_ENTRY_BYTES = 64 * 1024 * 1024;

function readZip(buf: Buffer): Map<string, Buffer> {
  let eocd = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 22 - 65535); i--) {
    if (buf.readUInt32LE(i) === 0x06054b50) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) throw new Error('XLSX: to nie jest archiwum ZIP');
  const count = buf.readUInt16LE(eocd + 10);
  let p = buf.readUInt32LE(eocd + 16);
  const out = new Map<string, Buffer>();
  for (let n = 0; n < count; n++) {
    if (buf.readUInt32LE(p) !== 0x02014b50) throw new Error('XLSX: uszkodzony katalog ZIP');
    const method = buf.readUInt16LE(p + 10);
    const compSize = buf.readUInt32LE(p + 20);
    const size = buf.readUInt32LE(p + 24);
    const nameLen = buf.readUInt16LE(p + 28);
    const extraLen = buf.readUInt16LE(p + 30);
    const commentLen = buf.readUInt16LE(p + 32);
    const local = buf.readUInt32LE(p + 42);
    const name = buf.toString('utf8', p + 46, p + 46 + nameLen);
    p += 46 + nameLen + extraLen + commentLen;
    if (size > MAX_ENTRY_BYTES) throw new Error(`XLSX: wpis ${name} zbyt duzy`);
    const dataStart = local + 30 + buf.readUInt16LE(local + 26) + buf.readUInt16LE(local + 28);
    const raw = buf.subarray(dataStart, dataStart + compSize);
    if (method === 0) out.set(name, Buffer.from(raw));
    else if (method === 8) out.set(name, inflateRawSync(raw, { maxOutputLength: MAX_ENTRY_BYTES }));
    else throw new Error(`XLSX: nieobslugiwana kompresja ${method}`);
  }
  return out;
}

function unescapeXml(s: string): string {
  return s.replace(/&(#x[0-9a-fA-F]+|#\d+|amp|lt|gt|quot|apos);/g, (_m, e: string) => {
    if (e === 'amp') return '&';
    if (e === 'lt') return '<';
    if (e === 'gt') return '>';
    if (e === 'quot') return '"';
    if (e === 'apos') return "'";
    const cp = e.startsWith('#x') ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
    return Number.isFinite(cp) && cp <= 0x10ffff ? String.fromCodePoint(cp) : '';
  });
}

function textOf(xml: string): string {
  let s = '';
  for (const m of xml.matchAll(/<t(?:\s[^>]*)?>([^<]*)<\/t>/g)) s += m[1] ?? '';
  return unescapeXml(s);
}

function colIndex(ref: string): number {
  let n = 0;
  for (const ch of ref) {
    if (ch < 'A' || ch > 'Z') break;
    n = n * 26 + (ch.charCodeAt(0) - 64);
  }
  return n - 1;
}

export function readXlsx(buf: Buffer): Cell[][] {
  const zip = readZip(buf);
  const get = (n: string): string | undefined => zip.get(n)?.toString('utf8');
  const sst: string[] = [];
  const sstXml = get('xl/sharedStrings.xml');
  if (sstXml) for (const m of sstXml.matchAll(/<si(?:\s[^>]*)?>([\s\S]*?)<\/si>/g)) sst.push(textOf(m[1] ?? ''));

  let sheetPath = 'xl/worksheets/sheet1.xml';
  const wb = get('xl/workbook.xml');
  const rels = get('xl/_rels/workbook.xml.rels');
  if (wb && rels) {
    const rid = /<sheet\s[^>]*r:id="([^"]+)"/.exec(wb)?.[1];
    if (rid) {
      for (const m of rels.matchAll(/<Relationship\s[^>]*>/g)) {
        const tag = m[0];
        if (new RegExp(`Id="${rid}"`).test(tag)) {
          const target = /Target="([^"]+)"/.exec(tag)?.[1];
          if (target) sheetPath = target.startsWith('/') ? target.slice(1) : `xl/${target}`;
        }
      }
    }
  }
  const sheet = get(sheetPath);
  if (!sheet) throw new Error('XLSX: brak arkusza');

  const rows: Cell[][] = [];
  for (const rm of sheet.matchAll(/<row\b([^>]*?)(?:\/>|>([\s\S]*?)<\/row>)/g)) {
    const rNum = Number(/\br="(\d+)"/.exec(rm[1] ?? '')?.[1] ?? rows.length + 1);
    const cells: Cell[] = [];
    for (const cm of (rm[2] ?? '').matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
      const attrs = cm[1] ?? '';
      const body = cm[2] ?? '';
      const idx = colIndex(/\br="([A-Z]+)\d+"/.exec(attrs)?.[1] ?? '');
      const t = /\bt="(\w+)"/.exec(attrs)?.[1] ?? 'n';
      const v = /<v>([^<]*)<\/v>/.exec(body)?.[1];
      let cell: Cell;
      if (t === 's') cell = { text: sst[Number(v)] ?? '', numeric: false };
      else if (t === 'inlineStr') cell = { text: textOf(body), numeric: false };
      else if (t === 'str' || t === 'e') cell = { text: unescapeXml(v ?? ''), numeric: false };
      else if (t === 'b') cell = { text: v === '1' ? 'TRUE' : 'FALSE', numeric: false };
      else cell = { text: v ?? '', numeric: v !== undefined };
      while (cells.length < (idx >= 0 ? idx : cells.length)) cells.push({ text: '', numeric: false });
      cells[idx >= 0 ? idx : cells.length] = cell;
    }
    while (rows.length < rNum - 1) rows.push([]);
    rows[rNum - 1] = cells;
  }
  return rows;
}
