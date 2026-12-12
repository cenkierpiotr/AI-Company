import { describe, expect, it } from 'vitest';
import { ServiceTokenRegistry } from '../../src/mcp/index.js';

const A1 = '11111111-1111-4111-8111-111111111111';
const A2 = '44444444-4444-4444-8444-444444444444';
const T1 = 'a'.repeat(40);
const T2 = 'b'.repeat(40);

describe('ServiceTokenRegistry', () => {
  it('mapuje token serwisowy na agents.id', () => {
    const r = new ServiceTokenRegistry({ [A1]: T1, [A2]: T2 });
    expect(r.resolve(T1)).toBe(A1);
    expect(r.resolve(T2)).toBe(A2);
  });

  it('zwraca undefined dla nieznanego lub pustego tokenu', () => {
    const r = new ServiceTokenRegistry({ [A1]: T1 });
    expect(r.resolve('c'.repeat(40))).toBeUndefined();
    expect(r.resolve('')).toBeUndefined();
    expect(r.resolve(T1 + 'x')).toBeUndefined();
  });

  it('odrzuca zbyt krótkie tokeny, niepoprawne identyfikatory agentów i duplikaty tokenów', () => {
    expect(() => new ServiceTokenRegistry({ [A1]: 'krotki' })).toThrow(/32/);
    expect(() => new ServiceTokenRegistry({ 'nie-uuid': T1 })).toThrow(/UUID/);
    expect(() => new ServiceTokenRegistry({ [A1]: T1, [A2]: T1 })).toThrow(/powtarza/);
  });

  it('parsuje JSON z pliku sekretów i odczytuje nagłówek Bearer', () => {
    const r = ServiceTokenRegistry.fromJson(JSON.stringify({ [A1]: T1 }));
    expect(r.resolveAuthorization(`Bearer ${T1}`)).toBe(A1);
    expect(r.resolveAuthorization(T1)).toBeUndefined();
    expect(r.resolveAuthorization(undefined)).toBeUndefined();
    expect(() => ServiceTokenRegistry.fromJson('[]')).toThrow();
  });
});
