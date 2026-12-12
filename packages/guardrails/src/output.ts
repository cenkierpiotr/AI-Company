import { createError } from '@acos/contracts';
import type { ActionableError } from '@acos/contracts';
import type { ZodType } from 'zod';

export type ValidateOutputResult<T> =
  | { ok: true; value: T }
  | { ok: false; error: ActionableError };

/** Znajduje pierwsza sciezke klucza obecnego w wejsciu, a usunietego przez schemat. */
function findExtraKey(input: unknown, parsed: unknown, path: string[] = []): string | undefined {
  if (Array.isArray(input) && Array.isArray(parsed)) {
    for (let i = 0; i < input.length; i++) {
      const r = findExtraKey(input[i], parsed[i], [...path, String(i)]);
      if (r) return r;
    }
    return undefined;
  }
  if (input && parsed && typeof input === 'object' && typeof parsed === 'object') {
    const p = parsed as Record<string, unknown>;
    for (const [k, v] of Object.entries(input as Record<string, unknown>)) {
      if (!Object.hasOwn(p, k)) return [...path, k].join('.');
      const r = findExtraKey(v, p[k], [...path, k]);
      if (r) return r;
    }
  }
  return undefined;
}

/** Waliduje wyjscie LLM (tekst JSON lub obiekt); pola spoza schematu (rowniez zagniezdzone) = odrzucenie. */
export function validateLlmOutput<T>(
  schema: ZodType<T>,
  raw: unknown,
  ctx: { correlation_id: string },
): ValidateOutputResult<T> {
  const fail = (message: string, field_errors?: { field: string; message: string }[]) => ({
    ok: false as const,
    error: createError({
      code: 'GUARDRAIL_BLOCKED',
      message,
      correlation_id: ctx.correlation_id,
      ...(field_errors ? { field_errors } : {}),
    }),
  });
  let input = raw;
  if (typeof raw === 'string') {
    try {
      input = JSON.parse(raw);
    } catch {
      return fail('Wyjście LLM nie jest poprawnym JSON.');
    }
  }
  const r = schema.safeParse(input);
  if (!r.success) {
    return fail(
      'Wyjście LLM niezgodne ze schematem.',
      r.error.issues.map((i) => ({ field: i.path.join('.'), message: i.message })),
    );
  }
  const extra = findExtraKey(input, r.data);
  if (extra) {
    return fail('Wyjście LLM zawiera pola spoza schematu.', [
      { field: extra, message: 'pole spoza schematu' },
    ]);
  }
  return { ok: true, value: r.data };
}
