import { describe, expect, it } from 'vitest';
import {
  ActionableErrorSchema,
  ERROR_CATALOG,
  createError,
  toHttp,
  toMcpResult,
  type ErrorCode,
} from '../src/errors.js';

const CID = 'urn:uuid:11111111-1111-4111-8111-111111111111';
const codes = Object.keys(ERROR_CATALOG) as ErrorCode[];

describe('katalog bledow', () => {
  it('kazdy kod ma niepusty fix_hint i status HTTP', () => {
    expect(codes.length).toBeGreaterThan(5);
    for (const c of codes) {
      expect(ERROR_CATALOG[c].fix_hint.trim().length).toBeGreaterThan(5);
      expect(ERROR_CATALOG[c].http).toBeGreaterThanOrEqual(400);
    }
  });
});

describe('createError', () => {
  it('buduje poprawny blad z katalogu', () => {
    const e = createError({ code: 'RATE_LIMITED', message: 'za duzo', correlation_id: CID, retry_after_ms: 500 });
    expect(ActionableErrorSchema.parse(e)).toEqual(e);
    expect(e.retryable).toBe(true);
    expect(e.retry_after_ms).toBe(500);
    expect(e.fix_hint).toBe(ERROR_CATALOG.RATE_LIMITED.fix_hint);
  });

  it('niepowtarzalne: retry_after_ms pomijane dla bledow nieretryowalnych', () => {
    const e = createError({ code: 'NOT_FOUND', message: 'brak', correlation_id: CID, retry_after_ms: 5 });
    expect(e.retryable).toBe(false);
    expect(e.retry_after_ms).toBeUndefined();
  });

  it('przenosi field_errors', () => {
    const e = createError({
      code: 'VALIDATION_FAILED',
      message: 'zle pola',
      correlation_id: CID,
      field_errors: [{ field: 'amount', message: 'musi byc dodatnie' }],
    });
    expect(e.field_errors).toHaveLength(1);
  });

  it('nie przepuszcza stack trace', () => {
    const msg = 'Boom\n    at foo (/srv/app/x.ts:10:5)\n    at bar (/srv/app/y.ts:2:1)';
    const e = createError({ code: 'INTERNAL', message: msg, correlation_id: CID });
    expect(e.message).not.toMatch(/\bat .*\(/);
    expect(e.message).not.toContain('/srv/app');
    expect(e.message).toContain('Boom');
  });

  it('maskuje PII w message i field_errors', () => {
    const e = createError({
      code: 'VALIDATION_FAILED',
      message: 'Klient jan.kowalski@example.com tel +48 600 700 800 PESEL 44051401359',
      correlation_id: CID,
      field_errors: [{ field: 'email', message: 'zly adres anna@firma.pl' }],
    });
    const s = JSON.stringify(e);
    expect(s).not.toContain('jan.kowalski@example.com');
    expect(s).not.toContain('600 700 800');
    expect(s).not.toContain('44051401359');
    expect(s).not.toContain('anna@firma.pl');
    expect(s).toContain('[REDACTED]');
  });
});

describe('mapowania', () => {
  it('toHttp zwraca status z katalogu i naglowek Retry-After', () => {
    const e = createError({ code: 'RATE_LIMITED', message: 'x', correlation_id: CID, retry_after_ms: 1500 });
    const r = toHttp(e);
    expect(r.status).toBe(429);
    expect(r.headers['Retry-After']).toBe('2');
    expect(r.body).toEqual(e);
  });

  it('toMcpResult ustawia isError i tresc JSON', () => {
    const e = createError({ code: 'NOT_FOUND', message: 'brak', correlation_id: CID });
    const r = toMcpResult(e);
    expect(r.isError).toBe(true);
    expect(r.content[0]?.type).toBe('text');
    expect(JSON.parse(r.content[0]?.text ?? '')).toEqual(e);
  });
});
