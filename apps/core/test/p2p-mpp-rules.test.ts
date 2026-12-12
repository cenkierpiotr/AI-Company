import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { isMpp, isMppConfigStale, parseMppConfig } from '../src/p2p/mpp-rules.js';

const cfg = parseMppConfig(JSON.parse(readFileSync(new URL('../../../config/mpp-gtu.json', import.meta.url), 'utf8')));

describe('MPP', () => {
  it('config z repo jest poprawny i ma review_by', () => {
    expect(cfg.threshold_minor).toBe(1_500_000);
    expect(isMppConfigStale(cfg, new Date('2026-12-02'))).toBe(false);
    expect(isMppConfigStale(cfg, new Date('2027-03-02'))).toBe(true);
  });
  it('granica: dokladnie 15 000 PLN to nie MPP, 15 000,01 tak', () => {
    expect(isMpp({ grossMinor: 1_500_000, gtu: ['GTU_01'], currency: 'PLN' }, cfg)).toBe(false);
    expect(isMpp({ grossMinor: 1_500_001, gtu: ['GTU_01'], currency: 'PLN' }, cfg)).toBe(true);
  });
  it('bez GTU z listy lub w obcej walucie nie jest MPP', () => {
    expect(isMpp({ grossMinor: 2_000_000, gtu: [], currency: 'PLN' }, cfg)).toBe(false);
    expect(isMpp({ grossMinor: 2_000_000, gtu: ['X'], currency: 'PLN' }, cfg)).toBe(false);
    expect(isMpp({ grossMinor: 2_000_000, gtu: ['GTU_01'], currency: 'EUR' }, cfg)).toBe(false);
  });
  it('odrzuca zepsuty config', () => {
    expect(() => parseMppConfig({ version: 'x' })).toThrow();
  });
});
