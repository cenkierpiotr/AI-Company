import { z } from 'zod';

/**
 * Trzystronne dopasowanie faktura / zamowienie (PO) / dokument przyjecia (PZ).
 * Wynik jest w pelni deterministyczny. Wszystkie obliczenia na bigint (ilosci w skali 1e4, kwoty w groszach),
 * procenty jako punkty bazowe (100 = 1%): zero float. LLM wolno wylacznie wyjasniac wynik (meta.explanation).
 */

const QTY_SCALE = 10_000n;
const BP = 10_000n;

const ToleranceSet = z.object({
  qty_pct_bp: z.number().int().min(0).max(10_000),
  price_pct_bp: z.number().int().min(0).max(10_000),
  amount_abs_minor: z.number().int().min(0),
});
export type ToleranceSet = z.infer<typeof ToleranceSet>;

const TolerancesConfig = z.object({
  version: z.string().min(1).max(64),
  categories: z.record(z.string().regex(/^[a-z0-9_-]{1,64}$/), ToleranceSet).refine((c) => 'default' in c, { message: 'brak kategorii default' }),
});
export type TolerancesConfig = z.infer<typeof TolerancesConfig>;

export function parseTolerancesConfig(raw: unknown): TolerancesConfig {
  return TolerancesConfig.parse(raw);
}

export interface MatchInvoiceLine {
  sku: string;
  /** Ilosc jako dziesietny string (do 4 miejsc), np. "10.5". */
  qty: string;
  unit: string;
  /** Cena jednostkowa netto w groszach. */
  unitPriceMinor: number;
}
export interface MatchInvoice {
  currency: string;
  /** Netto calej faktury w groszach. */
  netMinor: number;
  supplierNipHash?: string | null;
  lines: readonly MatchInvoiceLine[];
}
export interface MatchPo {
  poNumber: string;
  supplierNipHash: string | null;
  currency: string;
  lines: readonly MatchInvoiceLine[];
}
export interface MatchReceipt {
  poNumber: string;
  lines: readonly { sku: string; qty: string; unit: string }[];
}
export interface MatchInput {
  invoice: MatchInvoice;
  /** null gdy brak zamowienia. */
  po: MatchPo | null;
  /** Dokumenty przyjecia znane dla tego zamowienia (puste gdy brak). */
  receipts: readonly MatchReceipt[];
  /** Kategoria tolerancji; nieznana lub brak daje 'default'. */
  category?: string;
}

export type MatchField = 'qty_po' | 'qty_gr' | 'price' | 'amount' | 'sku_unknown' | 'unit' | 'currency' | 'supplier' | 'lines' | 'invalid_line';
export interface MatchMismatch {
  field: MatchField;
  sku?: string;
  /** Wartosci jako stringi (ilosc w zapisie dziesietnym, kwoty w groszach) lub kody. */
  expected: string;
  actual: string;
}
export type MatchResult = 'ok' | 'mismatch' | 'missing_doc';
export type MissingDoc = 'po' | 'goods_receipt';

export interface MatchOutcome {
  result: MatchResult;
  mismatches: MatchMismatch[];
  missing: MissingDoc[];
  category: string;
  toleranceVersion: string;
}

function parseQty(s: string): bigint | null {
  const m = /^(\d{1,14})(?:\.(\d{1,4}))?$/.exec(s);
  if (!m) return null;
  return BigInt(m[1] as string) * QTY_SCALE + BigInt((m[2] ?? '').padEnd(4, '0') || '0');
}

function fmtQty(q: bigint): string {
  const whole = q / QTY_SCALE;
  const frac = (q % QTY_SCALE).toString().padStart(4, '0').replace(/0+$/, '');
  return frac ? `${whole}.${frac}` : `${whole}`;
}

function isMinor(n: number): boolean {
  return Number.isSafeInteger(n) && n >= 0;
}

/** Dzielenie nieujemnych bigint z zaokragleniem polowek w gore. */
function divRound(num: bigint, den: bigint): bigint {
  return (2n * num + den) / (2n * den);
}

function abs(n: bigint): bigint {
  return n < 0n ? -n : n;
}

interface Agg {
  qty: bigint;
  /** suma qty(skala 1e4) * cena(grosze) */
  value: bigint;
  units: Set<string>;
}

function aggregate(
  lines: readonly { sku: string; qty: string; unit: string; unitPriceMinor?: number }[],
  withPrice: boolean,
  scope: string,
  bad: MatchMismatch[],
): Map<string, Agg> {
  const out = new Map<string, Agg>();
  for (const l of lines) {
    const q = parseQty(l.qty);
    const price = l.unitPriceMinor;
    if (q === null || (withPrice && (price === undefined || !isMinor(price)))) {
      bad.push({ field: 'invalid_line', sku: l.sku, expected: 'valid', actual: scope });
      continue;
    }
    const a = out.get(l.sku) ?? { qty: 0n, value: 0n, units: new Set<string>() };
    a.qty += q;
    a.value += withPrice ? q * BigInt(price as number) : 0n;
    a.units.add(l.unit);
    out.set(l.sku, a);
  }
  return out;
}

function cmp(a: MatchMismatch, b: MatchMismatch): number {
  const ka = `${a.field}\u0000${a.sku ?? ''}\u0000${a.expected}\u0000${a.actual}`;
  const kb = `${b.field}\u0000${b.sku ?? ''}\u0000${b.expected}\u0000${b.actual}`;
  return ka < kb ? -1 : ka > kb ? 1 : 0;
}

export function match3way(input: MatchInput, cfg: TolerancesConfig): MatchOutcome {
  const wanted = input.category !== undefined && Object.hasOwn(cfg.categories, input.category) ? input.category : 'default';
  const tol = cfg.categories[wanted] as ToleranceSet;
  const base = { category: wanted, toleranceVersion: cfg.version };

  const po = input.po;
  const receipts = po ? input.receipts.filter((r) => r.poNumber === po.poNumber) : [];
  const missing: MissingDoc[] = [];
  if (!po) missing.push('po');
  if (receipts.length === 0) missing.push('goods_receipt');
  if (missing.length > 0 || !po) return { ...base, result: 'missing_doc', mismatches: [], missing };

  const mm: MatchMismatch[] = [];
  const inv = input.invoice;
  if (inv.currency !== 'PLN' || po.currency !== 'PLN') mm.push({ field: 'currency', expected: 'PLN', actual: inv.currency !== 'PLN' ? inv.currency : po.currency });
  if (inv.supplierNipHash && po.supplierNipHash && inv.supplierNipHash !== po.supplierNipHash) {
    mm.push({ field: 'supplier', expected: 'po_supplier', actual: 'other_supplier' });
  }
  if (inv.lines.length === 0) mm.push({ field: 'lines', expected: '>=1', actual: '0' });

  const invAgg = aggregate(inv.lines, true, 'invoice', mm);
  const poAgg = aggregate(po.lines, true, 'po', mm);
  const grAgg = aggregate(
    receipts.flatMap((r) => r.lines),
    false,
    'goods_receipt',
    mm,
  );

  let expectedNet = 0n;
  for (const [sku, i] of invAgg) {
    const p = poAgg.get(sku);
    if (!p) {
      mm.push({ field: 'sku_unknown', sku, expected: 'in_po', actual: fmtQty(i.qty) });
      continue;
    }
    const g = grAgg.get(sku);
    if (![...i.units].every((u) => p.units.has(u)) || (g && ![...i.units].every((u) => g.units.has(u)))) {
      mm.push({ field: 'unit', sku, expected: [...p.units].sort().join('|'), actual: [...i.units].sort().join('|') });
    }
    // ilosc faktury nie moze przekroczyc zamowionej (ponad tolerancje)
    if (i.qty > p.qty && (i.qty - p.qty) * BP > p.qty * BigInt(tol.qty_pct_bp)) {
      mm.push({ field: 'qty_po', sku, expected: fmtQty(p.qty), actual: fmtQty(i.qty) });
    }
    // ilosc faktury ma zgadzac sie z przyjeta (w obie strony)
    const gq = g?.qty ?? 0n;
    if (abs(i.qty - gq) * BP > gq * BigInt(tol.qty_pct_bp)) {
      mm.push({ field: 'qty_gr', sku, expected: fmtQty(gq), actual: fmtQty(i.qty) });
    }
    // cena jednostkowa: |iV/iQ - pV/pQ| <= pV/pQ * bp  <=>  |iV*pQ - pV*iQ| * 1e4 <= pV*iQ*bp
    if (i.qty > 0n && p.qty > 0n) {
      const lhs = abs(i.value * p.qty - p.value * i.qty) * BP;
      if (lhs > p.value * i.qty * BigInt(tol.price_pct_bp)) {
        mm.push({ field: 'price', sku, expected: divRound(p.value, p.qty).toString(), actual: divRound(i.value, i.qty).toString() });
      }
      expectedNet += divRound(i.qty * p.value, p.qty * QTY_SCALE);
    }
  }

  if (!isMinor(inv.netMinor)) {
    mm.push({ field: 'invalid_line', expected: 'valid', actual: 'invoice_net' });
  } else {
    const diff = abs(BigInt(inv.netMinor) - expectedNet);
    const ok = diff <= BigInt(tol.amount_abs_minor) || diff * BP <= expectedNet * BigInt(tol.price_pct_bp);
    if (!ok) mm.push({ field: 'amount', expected: expectedNet.toString(), actual: String(inv.netMinor) });
  }

  mm.sort(cmp);
  return { ...base, result: mm.length > 0 ? 'mismatch' : 'ok', mismatches: mm, missing: [] };
}

/** Port LLM: tylko wyjasnienie rozbieznosci, wynik jest juz ustalony. */
export interface ExplainPort {
  explain(outcome: Readonly<MatchOutcome>): Promise<string>;
}

export interface MatchMeta {
  explanation?: string;
}

const EXPLANATION_MAX = 1000;

function deepFreeze<T>(o: T): T {
  if (o && typeof o === 'object') {
    for (const v of Object.values(o)) deepFreeze(v);
    Object.freeze(o);
  }
  return o;
}

/**
 * Liczy wynik deterministycznie i dopiero potem prosi LLM o wyjasnienie (tylko gdy result <> ok).
 * Wynik jest zamrozony przed wywolaniem LLM, a blad lub dziwna odpowiedz LLM nie zmienia niczego poza meta.
 */
export async function matchWithExplanation(
  input: MatchInput,
  cfg: TolerancesConfig,
  llm?: ExplainPort,
): Promise<{ outcome: Readonly<MatchOutcome>; meta: MatchMeta }> {
  const outcome = deepFreeze(match3way(input, cfg));
  const meta: MatchMeta = {};
  if (llm && outcome.result !== 'ok') {
    try {
      const text = await llm.explain(outcome);
      if (typeof text === 'string' && text.trim().length > 0) meta.explanation = text.trim().slice(0, EXPLANATION_MAX);
    } catch {
      // brak wyjasnienia nie wplywa na wynik
    }
  }
  return { outcome, meta };
}
