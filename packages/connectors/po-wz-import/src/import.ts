import {
  GoodsReceiptSchema,
  PurchaseOrderSchema,
  type GoodsReceipt,
  type GrLine,
  type PoLine,
  type PurchaseOrder,
} from '@acos/erp-adapter';
import { decodeText, parseCsv, type Cell } from './csv.js';
import type { Mapping } from './mapping.js';
import { normalizeNip, parseDate, parseDecimal, parseMinor, sha256Hex } from './normalize.js';
import { readXlsx } from './xlsx.js';

/** Blad wiersza: numer wiersza w pliku (naglowek = 1), pole kanoniczne i kod; bez wartosci komorki (moze byc PII). */
export interface RowError {
  row: number;
  field: string;
  code: string;
}

export interface ImportReport {
  kind: Mapping['kind'];
  mappingName: string;
  mappingVersion: number;
  sourceSha256: string;
  rowsTotal: number;
  rowsFailed: number;
  errors: RowError[];
}

export interface ParsedImport<T> {
  records: T[];
  /** liczba wierszy danych, ktore weszly do rekordow (rowsTotal - rowsFailed) */
  rowsAccepted: number;
  report: ImportReport;
}

/** Blad calego pliku (brak wymaganej kolumny, uszkodzony plik): nic nie jest importowane. */
export class ImportFileError extends Error {
  constructor(
    message: string,
    readonly fixHint: string,
  ) {
    super(message);
    this.name = 'ImportFileError';
  }
}

function toGrid(buf: Uint8Array, mapping: Mapping, filename?: string): Cell[][] {
  const isZip = buf.length > 3 && buf[0] === 0x50 && buf[1] === 0x4b && buf[2] === 0x03 && buf[3] === 0x04;
  const xlsx = isZip || /\.xlsx$/i.test(filename ?? '');
  try {
    if (xlsx) return readXlsx(Buffer.from(buf));
    return parseCsv(decodeText(buf, mapping.format.encoding), mapping.format.delimiter);
  } catch (e) {
    throw new ImportFileError(
      `Nie mozna odczytac pliku: ${e instanceof Error ? e.message : String(e)}`,
      'Sprawdz, czy plik to CSV (UTF-8 lub Windows-1250) albo XLSX i czy nie jest uszkodzony.',
    );
  }
}

const norm = (s: string): string => s.trim().toLowerCase();
const isEmptyRow = (r: Cell[]): boolean => r.every((c) => c.text.trim() === '');

interface Table {
  /** kanoniczny klucz -> indeks kolumny (-1 gdy kolumna opcjonalna nie istnieje) */
  idx: Record<string, number>;
  rows: { row: number; cells: Cell[] }[];
}

function toTable(grid: Cell[][], mapping: Mapping): Table {
  const headerRow = grid.findIndex((r) => !isEmptyRow(r));
  if (headerRow < 0) throw new ImportFileError('Plik jest pusty.', 'Dodaj wiersz naglowka i dane.');
  const headers = (grid[headerRow] as Cell[]).map((c) => norm(c.text));
  const idx: Record<string, number> = {};
  const missing: string[] = [];
  for (const [key, header] of Object.entries(mapping.columns)) {
    if (header === null) {
      idx[key] = -1;
      continue;
    }
    const i = headers.indexOf(norm(header));
    if (i < 0) missing.push(header);
    idx[key] = i;
  }
  if (missing.length > 0) {
    throw new ImportFileError(
      `Brak kolumn z mapowania ${mapping.name}.v${mapping.version}: ${missing.join(', ')}.`,
      'Wybierz inne mapowanie albo dodaj nowa wersje mapowania z naglowkami z tego pliku.',
    );
  }
  const rows: Table['rows'] = [];
  for (let i = headerRow + 1; i < grid.length; i++) {
    const cells = grid[i] as Cell[];
    if (!isEmptyRow(cells)) rows.push({ row: i + 1, cells });
  }
  return { idx, rows };
}

const cellOf = (t: Table, cells: Cell[], key: string): Cell => {
  const i = t.idx[key] ?? -1;
  return (i >= 0 ? cells[i] : undefined) ?? { text: '', numeric: false };
};
const textOf = (t: Table, cells: Cell[], key: string): string => cellOf(t, cells, key).text.trim();

const DOC_NUMBER = /^[^\s@]{1,64}$/;

interface Draft<L> {
  head: Record<string, string | null>;
  lines: { row: number; line: L }[];
  usedNos: Set<number>;
}

/** Wspolna petla: walidacja wierszy, grupowanie po numerze dokumentu, spojnosc naglowka, numeracja pozycji. */
function collect<L extends { lineNo: number }>(
  t: Table,
  docKey: string,
  headKeys: string[],
  parseHead: (cells: Cell[], row: number, errs: RowError[]) => Record<string, string | null> | null,
  parseLine: (cells: Cell[], row: number, errs: RowError[]) => Omit<L, 'lineNo'> | null,
): { drafts: Map<string, Draft<L>>; errors: RowError[]; failedRows: Set<number> } {
  const errors: RowError[] = [];
  const failedRows = new Set<number>();
  const drafts = new Map<string, Draft<L>>();
  for (const { row, cells } of t.rows) {
    const rowErrs: RowError[] = [];
    const doc = textOf(t, cells, docKey);
    if (!DOC_NUMBER.test(doc)) rowErrs.push({ row, field: docKey, code: doc === '' ? 'required' : 'invalid_number' });
    const head = parseHead(cells, row, rowErrs);
    const line = parseLine(cells, row, rowErrs);
    let lineNo: number | null = null;
    const rawNo = textOf(t, cells, 'lineNo');
    if (rawNo !== '') {
      const n = Number(rawNo);
      if (Number.isInteger(n) && n >= 1 && n <= 100000) lineNo = n;
      else rowErrs.push({ row, field: 'lineNo', code: 'invalid_line_no' });
    }
    const draft = drafts.get(doc);
    if (rowErrs.length === 0 && head && draft) {
      for (const k of headKeys) {
        if (draft.head[k] !== head[k]) rowErrs.push({ row, field: k, code: 'header_conflict' });
      }
      if (lineNo !== null && draft.usedNos.has(lineNo)) rowErrs.push({ row, field: 'lineNo', code: 'duplicate_line' });
    }
    if (rowErrs.length > 0 || !head || !line) {
      errors.push(...rowErrs);
      failedRows.add(row);
      continue;
    }
    const d = draft ?? { head, lines: [], usedNos: new Set<number>() };
    if (!draft) drafts.set(doc, d);
    if (lineNo === null) {
      lineNo = 1;
      while (d.usedNos.has(lineNo)) lineNo++;
    }
    d.usedNos.add(lineNo);
    d.lines.push({ row, line: { ...line, lineNo } as unknown as L });
  }
  return { drafts, errors, failedRows };
}

function report(mapping: Mapping, buf: Uint8Array, t: Table, errors: RowError[], failedRows: Set<number>): ImportReport {
  return {
    kind: mapping.kind,
    mappingName: mapping.name,
    mappingVersion: mapping.version,
    sourceSha256: sha256Hex(buf),
    rowsTotal: t.rows.length,
    rowsFailed: failedRows.size,
    errors,
  };
}

export function parsePurchaseOrders(buf: Uint8Array, mapping: Mapping, filename?: string): ParsedImport<PurchaseOrder> {
  if (mapping.kind !== 'purchase_orders') throw new ImportFileError(`Mapowanie ${mapping.name} jest dla ${mapping.kind}.`, 'Uzyj mapowania dla purchase_orders.');
  const { decimalSeparator: dec, dateFormat } = mapping.format;
  const t = toTable(toGrid(buf, mapping, filename), mapping);
  const { drafts, errors, failedRows } = collect<PoLine>(
    t,
    'poNumber',
    ['orderDate', 'supplierNipHash'],
    (cells, row, errs) => {
      const orderDate = parseDate(cellOf(t, cells, 'orderDate'), dateFormat);
      if (orderDate === null) errs.push({ row, field: 'orderDate', code: 'invalid_date' });
      let supplierNipHash: string | null = null;
      const rawNip = textOf(t, cells, 'supplierNip');
      if (rawNip !== '') {
        const nip = normalizeNip(rawNip);
        if (nip === null) errs.push({ row, field: 'supplierNip', code: 'invalid_nip' });
        else supplierNipHash = sha256Hex(nip);
      }
      return orderDate === null ? null : { orderDate, supplierNipHash };
    },
    (cells, row, errs) => {
      const sku = textOf(t, cells, 'sku');
      if (sku === '' || sku.length > 64) errs.push({ row, field: 'sku', code: sku === '' ? 'required' : 'too_long' });
      const unit = textOf(t, cells, 'unit');
      if (unit === '' || unit.length > 16) errs.push({ row, field: 'unit', code: unit === '' ? 'required' : 'too_long' });
      const qty = parseDecimal(cellOf(t, cells, 'qty'), dec, 4);
      if (qty === null) errs.push({ row, field: 'qty', code: 'invalid_quantity' });
      const unitPriceMinor = parseMinor(cellOf(t, cells, 'unitPrice'), dec);
      if (unitPriceMinor === null) errs.push({ row, field: 'unitPrice', code: 'invalid_price' });
      return sku === '' || sku.length > 64 || unit === '' || unit.length > 16 || qty === null || unitPriceMinor === null
        ? null
        : { sku, qty, unit, unitPriceMinor };
    },
  );
  const records: PurchaseOrder[] = [];
  for (const [poNumber, d] of drafts) {
    const parsed = PurchaseOrderSchema.safeParse({
      poNumber,
      supplierNipHash: d.head['supplierNipHash'] ?? null,
      orderDate: d.head['orderDate'],
      currency: 'PLN',
      lines: d.lines.map((l) => l.line),
    });
    if (parsed.success) records.push(parsed.data);
    else {
      for (const l of d.lines) {
        errors.push({ row: l.row, field: 'poNumber', code: 'schema_rejected' });
        failedRows.add(l.row);
      }
    }
  }
  errors.sort((a, b) => a.row - b.row);
  const rep = report(mapping, buf, t, errors, failedRows);
  return { records, rowsAccepted: rep.rowsTotal - rep.rowsFailed, report: rep };
}

export function parseGoodsReceipts(buf: Uint8Array, mapping: Mapping, filename?: string): ParsedImport<GoodsReceipt> {
  if (mapping.kind !== 'goods_receipts') throw new ImportFileError(`Mapowanie ${mapping.name} jest dla ${mapping.kind}.`, 'Uzyj mapowania dla goods_receipts.');
  const { decimalSeparator: dec, dateFormat } = mapping.format;
  const t = toTable(toGrid(buf, mapping, filename), mapping);
  const { drafts, errors, failedRows } = collect<GrLine>(
    t,
    'grNumber',
    ['poNumber', 'receiptDate'],
    (cells, row, errs) => {
      const poNumber = textOf(t, cells, 'poNumber');
      if (!DOC_NUMBER.test(poNumber)) errs.push({ row, field: 'poNumber', code: poNumber === '' ? 'required' : 'invalid_number' });
      const receiptDate = parseDate(cellOf(t, cells, 'receiptDate'), dateFormat);
      if (receiptDate === null) errs.push({ row, field: 'receiptDate', code: 'invalid_date' });
      return receiptDate === null || !DOC_NUMBER.test(poNumber) ? null : { poNumber, receiptDate };
    },
    (cells, row, errs) => {
      const sku = textOf(t, cells, 'sku');
      if (sku === '' || sku.length > 64) errs.push({ row, field: 'sku', code: sku === '' ? 'required' : 'too_long' });
      const unit = textOf(t, cells, 'unit');
      if (unit === '' || unit.length > 16) errs.push({ row, field: 'unit', code: unit === '' ? 'required' : 'too_long' });
      const qty = parseDecimal(cellOf(t, cells, 'qty'), dec, 4);
      if (qty === null) errs.push({ row, field: 'qty', code: 'invalid_quantity' });
      return sku === '' || sku.length > 64 || unit === '' || unit.length > 16 || qty === null ? null : { sku, qty, unit };
    },
  );
  const records: GoodsReceipt[] = [];
  for (const [grNumber, d] of drafts) {
    const parsed = GoodsReceiptSchema.safeParse({
      grNumber,
      poNumber: d.head['poNumber'],
      receiptDate: d.head['receiptDate'],
      erpDocType: 'PZ',
      lines: d.lines.map((l) => l.line),
    });
    if (parsed.success) records.push(parsed.data);
    else {
      for (const l of d.lines) {
        errors.push({ row: l.row, field: 'grNumber', code: 'schema_rejected' });
        failedRows.add(l.row);
      }
    }
  }
  errors.sort((a, b) => a.row - b.row);
  const rep = report(mapping, buf, t, errors, failedRows);
  return { records, rowsAccepted: rep.rowsTotal - rep.rowsFailed, report: rep };
}
