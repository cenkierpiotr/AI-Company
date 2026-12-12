import { LeanSixsigmaError, type ParetoRow } from './types.js';
// Czyste funkcje statystyczne Six Sigma. Bledne wejscie => LeanSixsigmaError('INVALID').

const bad = (m: string): never => {
  throw new LeanSixsigmaError('INVALID', m);
};
const fin = (n: number, what: string): void => {
  if (!Number.isFinite(n)) bad(`${what}: wymagana liczba skonczona.`);
};
const round2 = (n: number): number => Math.round(n * 100) / 100;

export const mean = (xs: readonly number[]): number => {
  if (xs.length === 0) bad('Srednia: pusta probka.');
  for (const x of xs) fin(x, 'Srednia');
  return xs.reduce((a, b) => a + b, 0) / xs.length;
};

/** Odchylenie standardowe probki (n-1). */
export const stdDev = (xs: readonly number[]): number => {
  if (xs.length < 2) bad('Odchylenie: wymagane co najmniej 2 pomiary.');
  const m = mean(xs);
  return Math.sqrt(xs.reduce((a, x) => a + (x - m) ** 2, 0) / (xs.length - 1));
};

/** DPMO = defekty / (jednostki * okazje) * 1e6. */
export const dpmo = (defects: number, units: number, opportunities: number): number => {
  if (!Number.isInteger(defects) || defects < 0) bad('Defekty: liczba calkowita >= 0.');
  if (!Number.isInteger(units) || units < 1) bad('Jednostki: liczba calkowita >= 1.');
  if (!Number.isInteger(opportunities) || opportunities < 1) bad('Okazje: liczba calkowita >= 1.');
  if (defects > units * opportunities) bad('Defekty przekraczaja liczbe okazji.');
  return (defects / (units * opportunities)) * 1e6;
};

/** Odwrotna dystrybuanta rozkladu normalnego (Wichura AS241, PPND16). */
export const inverseNormalCdf = (p: number): number => {
  if (!(p > 0 && p < 1)) bad('Prawdopodobienstwo musi lezec w (0,1).');
  const q = p - 0.5;
  if (Math.abs(q) <= 0.425) {
    const r = 0.180625 - q * q;
    return (
      (q * (((((((2509.0809287301226727 * r + 33430.575583588128105) * r + 67265.770927008700853) * r + 45921.953931549871457) * r + 13731.693765509461125) * r + 1971.5909503065514427) * r + 133.14166789178437745) * r + 3.387132872796366608)) /
      (((((((5226.495278852545925 * r + 28729.085735721942674) * r + 39307.89580009271061) * r + 21213.794301586595867) * r + 5394.1960214247511077) * r + 687.1870074920579083) * r + 42.313330701600911252) * r + 1)
    );
  }
  let r = q < 0 ? p : 1 - p;
  r = Math.sqrt(-Math.log(r));
  let v: number;
  if (r <= 5) {
    r -= 1.6;
    v =
      (((((((7.7454501427834140764e-4 * r + 0.0227238449892691845833) * r + 0.24178072517745061177) * r + 1.27045825245236838258) * r + 3.64784832476320460504) * r + 5.7694972214606914055) * r + 4.6303378461565452959) * r + 1.42343711074968357734) /
      (((((((1.05075007164441684324e-9 * r + 5.475938084995344946e-4) * r + 0.0151986665636164571966) * r + 0.14810397642748007459) * r + 0.68976733498510000455) * r + 1.6763848301838038494) * r + 2.05319162663775882187) * r + 1);
  } else {
    r -= 5;
    v =
      (((((((2.01033439929228813265e-7 * r + 2.71155556874348757815e-5) * r + 0.0012426609473880784386) * r + 0.026532189526576123093) * r + 0.29656057182850489123) * r + 1.7848265399172913358) * r + 5.4637849111641143699) * r + 6.6579046435011037772) /
      (((((((2.04426310338993978564e-15 * r + 1.4215117583164458887e-7) * r + 1.8463183175100546818e-5) * r + 7.868691311456132591e-4) * r + 0.0148753612908506148525) * r + 0.13692988092273580531) * r + 0.59983220655588793769) * r + 1);
  }
  return q < 0 ? -v : v;
};

/** Poziom sigma z DPMO (przesuniecie 1.5 sigma). null = poza zakresem (0 defektow lub 100% defektow). */
export const sigmaLevel = (dpmoValue: number): number | null => {
  if (Number.isNaN(dpmoValue) || dpmoValue < 0 || dpmoValue > 1e6) bad('DPMO: zakres 0-1000000.');
  if (dpmoValue === 0 || dpmoValue >= 1e6) return null;
  return inverseNormalCdf(1 - dpmoValue / 1e6) + 1.5;
};

const specs = (usl: number, lsl: number, sd: number): void => {
  fin(usl, 'USL');
  fin(lsl, 'LSL');
  fin(sd, 'Odchylenie');
  if (usl <= lsl) bad('USL musi byc wieksze od LSL.');
  if (sd < 0) bad('Odchylenie nie moze byc ujemne.');
};

/** Cp = (USL - LSL) / (6 sigma); null gdy sigma = 0. */
export const cp = (usl: number, lsl: number, sd: number): number | null => {
  specs(usl, lsl, sd);
  return sd === 0 ? null : (usl - lsl) / (6 * sd);
};

/** Cpk = min((USL - srednia), (srednia - LSL)) / (3 sigma); null gdy sigma = 0. */
export const cpk = (usl: number, lsl: number, meanValue: number, sd: number): number | null => {
  specs(usl, lsl, sd);
  fin(meanValue, 'Srednia');
  return sd === 0 ? null : Math.min(usl - meanValue, meanValue - lsl) / (3 * sd);
};

/** Poprawa procentowa baseline -> after zgodnie z kierunkiem wskaznika. */
export const improvementPct = (baseline: number, after: number, direction: 'lower_better' | 'higher_better'): number => {
  fin(baseline, 'Baseline');
  fin(after, 'Po poprawie');
  if (baseline === 0) bad('Baseline = 0: dzielenie przez zero.');
  const d = direction === 'lower_better' ? baseline - after : after - baseline;
  return round2((d / Math.abs(baseline)) * 100);
};

/** Pareto: malejaco po czestosci (remis alfabetycznie), udzial i udzial skumulowany w procentach. */
export const pareto = (items: readonly { cause: string; frequency: number }[]): ParetoRow[] => {
  for (const i of items) if (!Number.isFinite(i.frequency) || i.frequency < 0) bad('Czestosc: liczba >= 0.');
  const sorted = [...items].sort((a, b) => b.frequency - a.frequency || a.cause.localeCompare(b.cause, 'pl'));
  const total = sorted.reduce((a, i) => a + i.frequency, 0);
  let run = 0;
  return sorted.map((i, idx) => {
    run += i.frequency;
    const last = idx === sorted.length - 1;
    return {
      cause: i.cause,
      frequency: i.frequency,
      share: total === 0 ? 0 : round2((i.frequency / total) * 100),
      cumulative: total === 0 ? 0 : last ? 100 : round2((run / total) * 100),
    };
  });
};
