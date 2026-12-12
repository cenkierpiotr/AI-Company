import { describe, expect, it } from 'vitest';
import { isQuietHours, parseNightMode, quietEnd, type NightModeSettings } from '../../src/settings/night-mode.js';

const on: NightModeSettings = { enabled: true, start: '19:00', end: '06:55', tz: 'Europe/Warsaw' };

describe('isQuietHours', () => {
  it('liczy okno 19:00-06:55 w Europe/Warsaw (lato, UTC+2)', () => {
    expect(isQuietHours(new Date('2026-06-01T16:59:00Z'), on)).toBe(false); // 18:59
    expect(isQuietHours(new Date('2026-06-01T17:00:00Z'), on)).toBe(true); // 19:00
    expect(isQuietHours(new Date('2026-06-02T04:54:00Z'), on)).toBe(true); // 06:54
    expect(isQuietHours(new Date('2026-06-02T04:55:00Z'), on)).toBe(false); // 06:55
  });
  it('liczy okno w zimie (UTC+1)', () => {
    expect(isQuietHours(new Date('2026-01-15T17:59:00Z'), on)).toBe(false);
    expect(isQuietHours(new Date('2026-01-15T18:00:00Z'), on)).toBe(true);
  });
  it('wylaczone ustawienie nigdy nie daje ciszy', () => {
    expect(isQuietHours(new Date('2026-06-01T22:00:00Z'), { ...on, enabled: false })).toBe(false);
  });
  it('okno w obrebie jednej doby (bez przejscia przez polnoc)', () => {
    const s = { ...on, start: '01:00', end: '05:00' };
    expect(isQuietHours(new Date('2026-06-01T00:00:00Z'), s)).toBe(true); // 02:00
    expect(isQuietHours(new Date('2026-06-01T10:00:00Z'), s)).toBe(false);
  });
  it('uzywa strefy z ustawien, nie strefy procesu', () => {
    const ny = { ...on, tz: 'America/New_York' };
    expect(isQuietHours(new Date('2026-06-01T23:30:00Z'), ny)).toBe(true); // 19:30 w NY
    expect(isQuietHours(new Date('2026-06-01T22:30:00Z'), ny)).toBe(false); // 18:30 w NY
  });
  it('zwraca ten sam wynik przy TZ=UTC procesu', () => {
    const prev = process.env['TZ'];
    const probes = ['2026-06-01T16:59:00Z', '2026-06-01T17:00:00Z', '2026-06-02T04:55:00Z', '2026-01-15T18:00:00Z'];
    const base = probes.map((p) => isQuietHours(new Date(p), on));
    try {
      process.env['TZ'] = 'UTC';
      expect(probes.map((p) => isQuietHours(new Date(p), on))).toEqual(base);
      process.env['TZ'] = 'Pacific/Auckland';
      expect(probes.map((p) => isQuietHours(new Date(p), on))).toEqual(base);
    } finally {
      if (prev === undefined) delete process.env['TZ'];
      else process.env['TZ'] = prev;
    }
  });
});

describe('quietEnd', () => {
  it('zwraca koniec biezacej ciszy lub null poza cisza', () => {
    expect(quietEnd(new Date('2026-06-01T20:00:00Z'), on)?.toISOString()).toBe('2026-06-02T04:55:00.000Z');
    expect(quietEnd(new Date('2026-06-01T10:00:00Z'), on)).toBeNull();
  });
});

describe('parseNightMode', () => {
  it('parsuje wartosc z instance_settings', () => {
    expect(parseNightMode({ enabled: true, start: '19:00', end: '06:55', tz: 'Europe/Warsaw' })).toEqual(on);
  });
  it('odrzuca zly format godziny i nieznana strefe', () => {
    expect(() => parseNightMode({ enabled: true, start: '7pm', end: '06:55', tz: 'Europe/Warsaw' })).toThrow();
    expect(() => parseNightMode({ enabled: true, start: '19:00', end: '06:55', tz: 'Mars/Base' })).toThrow();
  });
});
