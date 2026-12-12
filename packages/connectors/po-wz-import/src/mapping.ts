import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { z } from 'zod';

export const MAPPINGS_DIR = new URL('../mappings/', import.meta.url).pathname;

const PO_KEYS = ['poNumber', 'lineNo', 'sku', 'qty', 'unit', 'unitPrice', 'orderDate', 'supplierNip'] as const;
const GR_KEYS = ['grNumber', 'poNumber', 'lineNo', 'sku', 'qty', 'unit', 'receiptDate'] as const;
// Kolumny opcjonalne: lineNo (numeracja z kolejnosci w pliku) i supplierNip.
const OPTIONAL = new Set(['lineNo', 'supplierNip']);

export const MappingSchema = z
  .object({
    name: z.string().regex(/^[a-z0-9-]+$/),
    version: z.number().int().positive(),
    kind: z.enum(['purchase_orders', 'goods_receipts']),
    format: z
      .object({
        delimiter: z.enum([',', ';', '\t', '|', 'auto']).default('auto'),
        encoding: z.enum(['utf-8', 'windows-1250', 'auto']).default('auto'),
        decimalSeparator: z.enum(['.', ',']).default('.'),
        dateFormat: z.enum(['YYYY-MM-DD', 'DD.MM.YYYY', 'DD/MM/YYYY']).default('YYYY-MM-DD'),
      })
      .default({ delimiter: 'auto', encoding: 'auto', decimalSeparator: '.', dateFormat: 'YYYY-MM-DD' }),
    // klucz kanoniczny -> naglowek kolumny w pliku (null = kolumny nie ma w pliku; dozwolone tylko dla opcjonalnych)
    columns: z.record(z.string(), z.string().min(1).nullable()),
  })
  .strict()
  .superRefine((m, ctx) => {
    const keys: readonly string[] = m.kind === 'purchase_orders' ? PO_KEYS : GR_KEYS;
    for (const k of keys) {
      if (!(k in m.columns)) ctx.addIssue({ code: 'custom', message: `brak klucza columns.${k}` });
      else if (m.columns[k] === null && !OPTIONAL.has(k)) ctx.addIssue({ code: 'custom', message: `columns.${k} jest wymagane` });
    }
    for (const k of Object.keys(m.columns)) if (!keys.includes(k)) ctx.addIssue({ code: 'custom', message: `nieznany klucz columns.${k}` });
  });
export type Mapping = z.infer<typeof MappingSchema>;

export function listMappingVersions(name: string, dir = MAPPINGS_DIR): number[] {
  const re = new RegExp(`^${name}\\.v(\\d+)\\.json$`);
  return readdirSync(dir)
    .map((f) => re.exec(f)?.[1])
    .filter((v): v is string => v !== undefined)
    .map(Number)
    .sort((a, b) => a - b);
}

/** Wczytuje mapowanie `<name>.v<N>.json`; bez `version` bierze najnowsze. Nazwa pliku musi zgadzac sie z trescia. */
export function loadMapping(name: string, version?: number, dir = MAPPINGS_DIR): Mapping {
  const v = version ?? listMappingVersions(name, dir).at(-1);
  if (v === undefined) throw new Error(`Brak mapowania ${name} w ${dir}`);
  const m = MappingSchema.parse(JSON.parse(readFileSync(join(dir, `${name}.v${v}.json`), 'utf8')));
  if (m.name !== name || m.version !== v) throw new Error(`Mapowanie ${name}.v${v}.json ma niezgodne name/version w tresci`);
  return m;
}
