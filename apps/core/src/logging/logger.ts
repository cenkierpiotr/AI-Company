import { pino, type Logger as PinoLogger } from 'pino';

/** W3: wspolny logger z redakcja PII (maile, telefony, PESEL, NIP, tokeny, naglowki Authorization). */

export const REDACTED = '[REDACTED]';

const SENSITIVE_KEY_RE = /^(authorization|proxy-authorization|cookie|set-cookie|password|passwd|pass|secret|token|access_token|refresh_token|api[-_]?key|x-api-key|x-engine-secret|x-nexus-signature|x-csrf-token)$/i;

// Kolejnosc ma znaczenie: tokeny i maile przed numerami, zeby nie ciac ich wzorcem telefonu.
const PATTERNS: Array<[RegExp, string]> = [
  [/\bBearer\s+[A-Za-z0-9._~+/=-]{8,}/gi, `Bearer ${REDACTED}`],
  [/\beyJ[A-Za-z0-9_-]{5,}\.[A-Za-z0-9_-]{5,}\.[A-Za-z0-9_-]*/g, REDACTED],
  [/[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+/g, REDACTED],
  [/\b\d{3}-\d{3}-\d{2}-\d{2}\b|\b\d{3}-\d{2}-\d{2}-\d{3}\b/g, REDACTED], // NIP z myslnikami
  [/(?<![\d+])(?:\+?48[ -]?)?(?:\d{3}[ -]\d{3}[ -]\d{3}|\d{9})(?!\d)/g, REDACTED], // telefon PL (NIP/PESEL ponizej)
  [/(?<!\d)\d{11}(?!\d)/g, REDACTED], // PESEL
  [/(?<!\d)\d{10}(?!\d)/g, REDACTED], // NIP bez myslnikow
  [/\+\d{1,3}[ -]?\d{2,4}[ -]?\d{3}[ -]?\d{2,4}\b/g, REDACTED], // telefon miedzynarodowy
];

export function redactString(s: string): string {
  // PESEL (11 cyfr) i NIP (10) wycinamy przed telefonem 9-cyfrowym, zeby nie zostawic ogona.
  let out = s;
  for (const idx of [0, 1, 2, 3, 5, 6, 4, 7]) {
    const [re, to] = PATTERNS[idx] as [RegExp, string];
    out = out.replace(re, to);
  }
  return out;
}

export function redactValue(v: unknown, depth = 0): unknown {
  if (typeof v === 'string') return redactString(v);
  if (v === null || typeof v !== 'object') return v;
  if (depth > 6) return REDACTED;
  if (v instanceof Error) return { name: v.name, message: redactString(v.message), ...(v.stack ? { stack: redactString(v.stack) } : {}) };
  if (Array.isArray(v)) return v.map((x) => redactValue(x, depth + 1));
  const out: Record<string, unknown> = {};
  for (const [k, val] of Object.entries(v as Record<string, unknown>)) {
    out[k] = SENSITIVE_KEY_RE.test(k) ? REDACTED : redactValue(val, depth + 1);
  }
  return out;
}

/** Minimalny interfejs zgodny z istniejacym `logger` core (debug/info/warn/error z jednym komunikatem). */
export interface CoreLogger {
  debug(m: string, extra?: unknown): void;
  info(m: string, extra?: unknown): void;
  warn(m: string, extra?: unknown): void;
  error(m: string, extra?: unknown): void;
}

export interface LoggerOptions {
  level?: string;
  /** Strumien wyjsciowy (testy); domyslnie stdout. */
  destination?: { write(chunk: string): void };
  bindings?: Record<string, unknown>;
}

export function createLogger(opts: LoggerOptions = {}): CoreLogger & { raw: PinoLogger } {
  const base: PinoLogger = pino(
    {
      level: opts.level ?? 'info',
      base: opts.bindings ?? undefined,
      timestamp: pino.stdTimeFunctions.isoTime,
      // Druga warstwa: sciezki znanych naglowkow w obiektach logowanych bezposrednio przez pino/fastify.
      redact: { paths: ['req.headers.authorization', 'req.headers.cookie', 'headers.authorization', 'headers.cookie', 'authorization'], censor: REDACTED },
      hooks: {
        logMethod(args, method) {
          const red = args.map((a) => redactValue(a)) as unknown as Parameters<typeof method>;
          method.apply(this, red);
        },
      },
    },
    opts.destination ?? pino.destination(1),
  );
  const call = (lvl: 'debug' | 'info' | 'warn' | 'error') => (m: string, extra?: unknown) => {
    if (extra === undefined) base[lvl](m);
    else base[lvl](extra as object, m);
  };
  return { debug: call('debug'), info: call('info'), warn: call('warn'), error: call('error'), raw: base };
}

export function loggerFromEnv(env: Record<string, string | undefined>): CoreLogger {
  return createLogger({ level: env['ACOS_LOG_LEVEL'] ?? 'info' });
}
