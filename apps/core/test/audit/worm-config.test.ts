import { describe, expect, it } from 'vitest';
import { WormRequiredError, resolveWormConfig } from '../../src/audit/worm-config.js';

describe('resolveWormConfig', () => {
  it('produkcja z katalogiem: używa katalogu bez ostrzeżenia', () => {
    expect(resolveWormConfig({ NODE_ENV: 'production', AUDIT_WORM_DIR: '/mnt/worm' })).toEqual({ dir: '/mnt/worm', warning: undefined });
  });
  it('produkcja bez katalogu: odmowa startu', () => {
    expect(() => resolveWormConfig({ NODE_ENV: 'production' })).toThrow(WormRequiredError);
    expect(() => resolveWormConfig({ NODE_ENV: 'production' })).toThrow(/AUDIT_WORM_DIR/);
  });
  it('produkcja z pustym lub białym katalogiem: odmowa', () => {
    expect(() => resolveWormConfig({ NODE_ENV: 'production', AUDIT_WORM_DIR: '' })).toThrow(WormRequiredError);
    expect(() => resolveWormConfig({ NODE_ENV: 'production', AUDIT_WORM_DIR: '   ' })).toThrow(WormRequiredError);
  });
  it('produkcja z wyjątkiem ACOS_ALLOW_NO_WORM=1: start z ostrzeżeniem', () => {
    const c = resolveWormConfig({ NODE_ENV: 'production', ACOS_ALLOW_NO_WORM: '1' });
    expect(c.dir).toBeUndefined();
    expect(c.warning).toMatch(/ACOS_ALLOW_NO_WORM/);
  });
  it('wyjątek działa tylko dla dokładnie 1', () => {
    expect(() => resolveWormConfig({ NODE_ENV: 'production', ACOS_ALLOW_NO_WORM: 'true' })).toThrow(WormRequiredError);
  });
  it('poza produkcją brak katalogu jest dozwolony (ostrzeżenie)', () => {
    const c = resolveWormConfig({});
    expect(c.dir).toBeUndefined();
    expect(c.warning).toBeDefined();
    expect(resolveWormConfig({ NODE_ENV: 'test', AUDIT_WORM_DIR: '/x' }).dir).toBe('/x');
  });
});
