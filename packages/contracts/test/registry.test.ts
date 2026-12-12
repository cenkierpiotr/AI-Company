import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { SchemaRegistry } from '../src/registry.js';

const v100 = z.object({ invoice_id: z.string(), amount_pln: z.number() });
const v110 = v100.extend({ note: z.string().optional() });
const v110bad = v100.extend({ note: z.string() });
const v110retype = z.object({ invoice_id: z.string(), amount_pln: z.string() });

describe('SchemaRegistry', () => {
  it('odrzuca typ bez wersji lub z niepoprawna wersja', () => {
    const r = new SchemaRegistry();
    expect(() => r.register({ type: 'a.b', version: '', schema: v100 })).toThrow();
    expect(() => r.register({ type: 'a.b', version: '1.0', schema: v100 })).toThrow();
    expect(() => r.register({ type: 'a.b', schema: v100 } as never)).toThrow();
  });

  it('rejestruje i zwraca wersje, latest to najwyzsza', () => {
    const r = new SchemaRegistry();
    r.register({ type: 'a.b', version: '1.0.0', schema: v100 });
    r.register({ type: 'a.b', version: '1.1.0', schema: v110 });
    expect(r.get('a.b', '1.0.0')).toBe(v100);
    expect(r.latest('a.b').version).toBe('1.1.0');
    expect(r.get('a.b', '9.9.9')).toBeUndefined();
  });

  it('odrzuca duplikat tej samej wersji', () => {
    const r = new SchemaRegistry();
    r.register({ type: 'a.b', version: '1.0.0', schema: v100 });
    expect(() => r.register({ type: 'a.b', version: '1.0.0', schema: v100 })).toThrow();
  });

  it('MINOR moze dodac tylko pola opcjonalne', () => {
    const r = new SchemaRegistry();
    r.register({ type: 'a.b', version: '1.0.0', schema: v100 });
    expect(() => r.register({ type: 'a.b', version: '1.1.0', schema: v110bad })).toThrow(/MINOR/);
    expect(() => r.register({ type: 'a.b', version: '1.1.0', schema: v110retype })).toThrow(/MINOR/);
    r.register({ type: 'a.b', version: '1.1.0', schema: v110 });
  });

  it('MAJOR moze zlamac kompatybilnosc', () => {
    const r = new SchemaRegistry();
    r.register({ type: 'a.b', version: '1.0.0', schema: v100 });
    r.register({ type: 'a.b', version: '2.0.0', schema: v110bad });
    expect(r.latest('a.b').version).toBe('2.0.0');
  });

  it('latest dla nieznanego typu rzuca', () => {
    expect(() => new SchemaRegistry().latest('x.y')).toThrow();
  });
});
