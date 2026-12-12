import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { EnvelopeSchema, MAX_DEPTH, envelopeJsonSchema, parseEnvelope } from '../src/envelope.js';

const rd = (rel: string): string => readFileSync(fileURLToPath(new URL(rel, import.meta.url)), 'utf8');
const fixture = (): Record<string, unknown> => JSON.parse(rd('../../testing/fixtures/envelope.example.json'));

describe('parseEnvelope', () => {
  it('przyjmuje przyklad z design doc par. 9', () => {
    const env = parseEnvelope(fixture());
    expect(env.type).toBe('finance.expense.anomaly_detected');
    expect(env.taint.level).toBe('untrusted');
  });

  it.each(['id', 'instance', 'spec_version', 'schema_version', 'type', 'source', 'actor', 'intent_id',
    'causation_depth', 'correlation_id', 'causation_id', 'idempotency_key', 'ts', 'taint', 'payload'])(
    'odrzuca brak pola %s',
    (field) => {
      const raw = fixture();
      delete raw[field];
      expect(() => parseEnvelope(raw)).toThrow();
    },
  );

  it('odrzuca zla wersje schematu', () => {
    expect(() => parseEnvelope({ ...fixture(), schema_version: '1.0' })).toThrow();
    expect(() => parseEnvelope({ ...fixture(), schema_version: 'abc' })).toThrow();
  });

  it('odrzuca id i correlation_id bez urn:uuid:', () => {
    expect(() => parseEnvelope({ ...fixture(), id: '8b3e8e2c-4911-40c2-9e32-2d148bfa2e9a' })).toThrow();
    expect(() => parseEnvelope({ ...fixture(), correlation_id: 'x' })).toThrow();
  });

  it('odrzuca ts spoza ISO-8601 UTC', () => {
    expect(() => parseEnvelope({ ...fixture(), ts: '2026-11-30T08:27:49+01:00' })).toThrow();
    expect(() => parseEnvelope({ ...fixture(), ts: '30.11.2026' })).toThrow();
  });

  it('odrzuca causation_depth ponad MAX_DEPTH', () => {
    expect(MAX_DEPTH).toBe(5);
    expect(parseEnvelope({ ...fixture(), causation_depth: 5 }).causation_depth).toBe(5);
    expect(() => parseEnvelope({ ...fixture(), causation_depth: 6 })).toThrow();
    expect(() => parseEnvelope({ ...fixture(), causation_depth: -1 })).toThrow();
  });

  it('odrzuca pole trust_level (taint wyliczany, nie deklarowany)', () => {
    expect(() => parseEnvelope({ ...fixture(), trust_level: 'trusted' })).toThrow();
  });

  it('ignoruje taint.level od producenta i przelicza ze zrodel', () => {
    const env = parseEnvelope({
      ...fixture(),
      taint: { level: 'trusted', sources: ['evt.invoice.received'] },
    });
    expect(env.taint.level).toBe('untrusted');
  });

  it('przyjmuje kopertie bez taint.level i wylicza poziom', () => {
    const env = parseEnvelope({ ...fixture(), taint: { sources: ['human:alice', 'agent:cfo:x'] } });
    expect(env.taint.level).toBe('internal');
  });

  it('confidence_score tylko w meta, w zakresie 0..1', () => {
    expect(() => parseEnvelope({ ...fixture(), meta: { confidence_score: 1.5 } })).toThrow();
    expect(() => parseEnvelope({ ...fixture(), confidence_score: 0.5 })).toThrow();
  });
});

describe('JSON Schema', () => {
  it('snapshot schematu zgadza sie z packages/contracts/schemas/envelope.v1.schema.json', () => {
    const onDisk = JSON.parse(rd('../schemas/envelope.v1.schema.json'));
    expect(envelopeJsonSchema()).toEqual(onDisk);
  });

  it('EnvelopeSchema jest obiektem Zod', () => {
    expect(EnvelopeSchema).toBeInstanceOf(z.ZodType);
  });
});
