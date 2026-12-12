import { z } from 'zod';

export const ERROR_CATALOG = {
  VALIDATION_FAILED: {
    http: 400,
    retryable: false,
    fix_hint: 'Popraw pola wskazane w field_errors i wyślij żądanie ponownie.',
  },
  UNAUTHENTICATED: {
    http: 401,
    retryable: false,
    fix_hint: 'Uwierzytelnij się poprawnym tokenem i ponów żądanie.',
  },
  FORBIDDEN: {
    http: 403,
    retryable: false,
    fix_hint: 'Poproś administratora o nadanie wymaganej roli lub uprawnienia.',
  },
  NOT_FOUND: {
    http: 404,
    retryable: false,
    fix_hint: 'Sprawdź identyfikator zasobu i upewnij się, że zasób istnieje.',
  },
  CONFLICT: {
    http: 409,
    retryable: false,
    fix_hint: 'Pobierz aktualny stan zasobu i ponów operację na jego podstawie.',
  },
  IDEMPOTENCY_CONFLICT: {
    http: 409,
    retryable: false,
    fix_hint: 'Użyj nowego idempotency_key albo tego samego ładunku co w pierwszym żądaniu.',
  },
  DEPTH_EXCEEDED: {
    http: 422,
    retryable: false,
    fix_hint: 'Przerwij łańcuch przyczynowy i zleć kontynuację człowiekowi.',
  },
  GUARDRAIL_BLOCKED: {
    http: 422,
    retryable: false,
    fix_hint: 'Zmień treść lub zakres akcji tak, aby spełniała politykę guardrails.',
  },
  APPROVAL_REQUIRED: {
    http: 403,
    retryable: false,
    fix_hint: 'Utwórz prośbę o zatwierdzenie i poczekaj na decyzję osoby zatwierdzającej.',
  },
  COMPLIANCE_GATE_CLOSED: {
    http: 403,
    retryable: false,
    fix_hint: 'Bramka zgodnosci (DPIA, umowa powierzenia, flaga execute) jest zamknieta: administrator musi ja otworzyc po decyzji prawnej.',
  },
  RATE_LIMITED: {
    http: 429,
    retryable: true,
    fix_hint: 'Odczekaj retry_after_ms i ponów żądanie z wykładniczym opóźnieniem.',
  },
  INTERNAL: {
    http: 500,
    retryable: false,
    fix_hint: 'Zgłoś błąd administratorowi, podając correlation_id.',
  },
  UNAVAILABLE: {
    http: 503,
    retryable: true,
    fix_hint: 'Usługa jest chwilowo niedostępna, ponów żądanie po krótkiej przerwie.',
  },
  PROCESSOR_NOT_AUTHORIZED: {
    http: 403,
    retryable: false,
    fix_hint: 'Dane osobowe mogą trafić tylko do dostawcy z podpisaną umową powierzenia (DPA); użyj dostawcy lokalnego albo dopisz DPA w instance_settings.llm_processors.',
  },
  BUDGET_EXCEEDED: {
    http: 429,
    retryable: false,
    fix_hint: 'Dzienny limit wywołań LLM dla agenta został wyczerpany; poczekaj do nowego dnia lub zwiększ limit w polityce.',
  },
  AI_SYSTEM_NOT_REGISTERED: {
    http: 422,
    retryable: false,
    fix_hint: 'Agent może zostać aktywowany tylko po dodaniu pozycji w rejestrze systemów AI (ai_systems) w panelu zgodności.',
  },
  RACI_INVALID: {
    http: 422,
    retryable: false,
    fix_hint: 'Proces wymaga w macierzy RACI co najmniej jednej roli R i dokladnie jednej roli A (czlowiek, gdy proces wymaga podpisu czlowieka); uzupelnij macierz i aktywuj ponownie.',
  },
  AGENT_NOT_ACCREDITED: {
    http: 403,
    retryable: false,
    fix_hint: 'Agent musi miec aktywna akredytacje (agent_accreditations); nadaje ja admin po wpisie w rejestrze systemow AI.',
  },
  INVOICE_CURRENCY_UNSUPPORTED: {
    http: 422,
    retryable: false,
    fix_hint: 'System obsluguje tylko faktury w PLN; faktury w walucie obcej wprowadz recznie albo poczekaj na obsluge walut.',
  },
  INVOICE_INVALID: {
    http: 422,
    retryable: false,
    fix_hint: 'Faktura nie przeszla walidacji (NIP, sumy kontrolne, korekta); popraw dokument zrodlowy lub zajmij sie nim recznie w pozycji Wymaga uwagi.',
  },
  COMPLIANCE_PROCESSOR_MISSING: {
    http: 403,
    retryable: false,
    fix_hint: 'Dokument z danymi osobowymi nie moze trafic do dostawcy LLM bez podpisanej umowy powierzenia (G2); podpisz DPA albo uzyj dostawcy lokalnego.',
  },
} as const satisfies Record<string, { http: number; retryable: boolean; fix_hint: string }>;

export type ErrorCode = keyof typeof ERROR_CATALOG;

const codeList = Object.keys(ERROR_CATALOG) as [ErrorCode, ...ErrorCode[]];

export const FieldErrorSchema = z.object({ field: z.string(), message: z.string() });

export const ActionableErrorSchema = z.object({
  code: z.enum(codeList),
  message: z.string(),
  retryable: z.boolean(),
  retry_after_ms: z.number().int().nonnegative().optional(),
  fix_hint: z.string().min(1),
  field_errors: z.array(FieldErrorSchema).optional(),
  correlation_id: z.string(),
});

export type ActionableError = z.infer<typeof ActionableErrorSchema>;

const REDACTED = '[REDACTED]';
// Kolejnosc ma znaczenie: od najbardziej specyficznych wzorcow.
const PII_PATTERNS: RegExp[] = [
  /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g,
  /\bPL\s?\d{2}(?:\s?\d{4}){6}\b/gi,
  /\b(?:\d[ -]?){13,19}\b/g,
  /\+?\d(?:[ -]?\d){8,}/g,
];

function sanitize(text: string): string {
  const withoutStack = text
    .split('\n')
    .filter((line) => !/^\s+at\s/.test(line))
    .join('\n')
    .trim();
  return PII_PATTERNS.reduce((acc, re) => acc.replace(re, REDACTED), withoutStack);
}

export interface CreateErrorInput {
  code: ErrorCode;
  message: string;
  correlation_id: string;
  retry_after_ms?: number;
  field_errors?: { field: string; message: string }[];
}

export function createError(input: CreateErrorInput): ActionableError {
  const spec = ERROR_CATALOG[input.code];
  const out: ActionableError = {
    code: input.code,
    message: sanitize(input.message),
    retryable: spec.retryable,
    fix_hint: spec.fix_hint,
    correlation_id: input.correlation_id,
  };
  if (spec.retryable && input.retry_after_ms !== undefined) {
    out.retry_after_ms = input.retry_after_ms;
  }
  if (input.field_errors) {
    out.field_errors = input.field_errors.map((f) => ({
      field: f.field,
      message: sanitize(f.message),
    }));
  }
  return out;
}

export function toHttp(e: ActionableError): {
  status: number;
  headers: Record<string, string>;
  body: ActionableError;
} {
  const headers: Record<string, string> = {};
  if (e.retry_after_ms !== undefined) {
    headers['Retry-After'] = String(Math.ceil(e.retry_after_ms / 1000));
  }
  return { status: ERROR_CATALOG[e.code].http, headers, body: e };
}

export function toMcpResult(e: ActionableError): {
  isError: true;
  content: { type: 'text'; text: string }[];
} {
  return { isError: true, content: [{ type: 'text', text: JSON.stringify(e) }] };
}
