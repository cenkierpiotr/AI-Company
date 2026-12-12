import { z } from 'zod';

type Env = Record<string, string | undefined>;

const ModelPriceSchema = z.strictObject({
  /** Cena za 1 mln tokenów wejściowych, w walucie `currency`. */
  inPerMTok: z.number().nonnegative(),
  /** Cena za 1 mln tokenów wyjściowych. */
  outPerMTok: z.number().nonnegative(),
  currency: z.enum(['PLN', 'USD']),
});
export type ModelPrice = z.infer<typeof ModelPriceSchema>;

const PricingJsonSchema = z.record(z.string().min(1), ModelPriceSchema);

/** Konserwatywna cena zastępcza dla modelu bez wpisu w cenniku (zawyża koszt, nie zaniża). */
export const FALLBACK_PRICE: ModelPrice = { inPerMTok: 15, outPerMTok: 75, currency: 'PLN' };

export class PricingError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'PricingError';
  }
}

/** Cennik per model (PLN lub USD) z kursem USD/PLN; koszt zwracany w groszach (PLN minor), zaokrąglany w górę. */
export class PriceBook {
  constructor(
    private readonly prices: ReadonlyMap<string, ModelPrice>,
    private readonly usdPln: number | undefined,
    private readonly fallback: ModelPrice = FALLBACK_PRICE,
  ) {
    for (const [model, p] of prices) this.rate(p, model);
    this.rate(fallback, 'fallback');
  }

  private rate(p: ModelPrice, label: string): number {
    if (p.currency === 'PLN') return 1;
    if (this.usdPln === undefined) throw new PricingError(`Cena modelu ${label} w USD wymaga LLM_USD_PLN_RATE`);
    return this.usdPln;
  }

  has(model: string): boolean {
    return this.prices.has(model);
  }

  /** Koszt wywołania w groszach PLN; model spoza cennika liczony ceną zastępczą. */
  costMinor(model: string, tokensIn: number, tokensOut: number): number {
    const p = this.prices.get(model) ?? this.fallback;
    const pln = ((Math.max(0, tokensIn) * p.inPerMTok + Math.max(0, tokensOut) * p.outPerMTok) / 1_000_000) * this.rate(p, model);
    return Math.ceil(pln * 100 - 1e-9);
  }
}

/** Cennik z env: LLM_PRICING_JSON ({"model":{"inPerMTok":3,"outPerMTok":15,"currency":"USD"}}), LLM_USD_PLN_RATE. */
export function priceBookFromEnv(env: Env): PriceBook {
  const raw = env['LLM_PRICING_JSON'];
  const prices = new Map<string, ModelPrice>();
  if (raw && raw.trim() !== '') {
    let parsed: unknown;
    try {
      parsed = JSON.parse(raw);
    } catch {
      throw new PricingError('LLM_PRICING_JSON nie jest poprawnym JSON');
    }
    const r = PricingJsonSchema.safeParse(parsed);
    if (!r.success) throw new PricingError(`LLM_PRICING_JSON niepoprawny: ${r.error.message}`);
    for (const [k, v] of Object.entries(r.data)) prices.set(k, v);
  }
  const rateRaw = env['LLM_USD_PLN_RATE'];
  let usdPln: number | undefined;
  if (rateRaw !== undefined && rateRaw.trim() !== '') {
    usdPln = Number(rateRaw);
    if (!Number.isFinite(usdPln) || usdPln <= 0) throw new PricingError('LLM_USD_PLN_RATE musi być liczbą dodatnią');
  }
  return new PriceBook(prices, usdPln);
}
