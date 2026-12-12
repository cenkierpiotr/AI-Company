import { z } from 'zod';

const MppConfig = z.object({
  version: z.string().min(1),
  review_by: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  threshold_minor: z.number().int().positive(),
  gtu_codes: z.array(z.string().min(1)).min(1),
});
export type MppConfig = z.infer<typeof MppConfig>;

export function parseMppConfig(raw: unknown): MppConfig {
  return MppConfig.parse(raw);
}

/** Konfiguracja po review_by jest przeterminowana: wynik nadal liczony, ale wolajacy dostaje flage. */
export function isMppConfigStale(cfg: MppConfig, now: Date): boolean {
  return now.getTime() > Date.parse(`${cfg.review_by}T23:59:59Z`);
}

export interface MppInput {
  /** Kwota brutto w groszach. */
  grossMinor: number;
  gtu: readonly string[];
  currency: string;
}

/** MPP: brutto powyzej progu (ostro >) i co najmniej jeden kod GTU z listy; tylko PLN. */
export function isMpp(input: MppInput, cfg: MppConfig): boolean {
  if (input.currency !== 'PLN') return false;
  if (input.grossMinor <= cfg.threshold_minor) return false;
  const codes = new Set(cfg.gtu_codes);
  return input.gtu.some((g) => codes.has(g));
}
