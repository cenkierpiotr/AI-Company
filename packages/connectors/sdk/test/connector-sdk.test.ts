import { describe, expect, it } from 'vitest';
import {
  InMemoryConnectorSettings,
  ModeViolationError,
  RecordingTransport,
  ReplayTransport,
  assertMode,
  defaultMode,
  isWithinPollingWindow,
  type HttpRequest,
  type HttpResponse,
  type HttpTransport,
  type RecordedExchange,
} from '../src/index.js';

describe('assertMode', () => {
  it('out + execute rzuca blad bez flagi bramki', () => {
    expect(() => assertMode('out', 'execute')).toThrow(ModeViolationError);
    expect(() => assertMode('out', 'execute', { executeAllowed: false })).toThrow(/execute_allowed/);
  });

  it('out + execute przechodzi tylko z jawna flaga bramki', () => {
    expect(() => assertMode('out', 'execute', { executeAllowed: true })).not.toThrow();
  });

  it('out + draft i in + read zawsze przechodza', () => {
    expect(() => assertMode('out', 'draft')).not.toThrow();
    expect(() => assertMode('in', 'read')).not.toThrow();
  });

  it('niespojne pary direction/mode sa odrzucane', () => {
    expect(() => assertMode('in', 'draft')).toThrow(ModeViolationError);
    expect(() => assertMode('in', 'execute', { executeAllowed: true })).toThrow(ModeViolationError);
    expect(() => assertMode('out', 'read')).toThrow(ModeViolationError);
  });
});

describe('connector_settings', () => {
  it('domyslny tryb: draft dla out, read dla in', () => {
    expect(defaultMode('out')).toBe('draft');
    expect(defaultMode('in')).toBe('read');
    const s = new InMemoryConnectorSettings();
    expect(s.get('bank-draft', 'out').mode).toBe('draft');
    expect(s.get('ksef-read', 'in').mode).toBe('read');
  });

  it('zmiana na execute bez bramki jest odrzucona i nie zmienia stanu', () => {
    const s = new InMemoryConnectorSettings();
    expect(() =>
      s.set({ connector: 'bank-draft', direction: 'out', mode: 'execute', changedBy: 'admin-1', reasonCode: 'test' }),
    ).toThrow(ModeViolationError);
    expect(s.get('bank-draft', 'out').mode).toBe('draft');
  });

  it('zmiana z bramka zapisuje autora i kod powodu', () => {
    const s = new InMemoryConnectorSettings({ executeAllowed: true });
    s.set({ connector: 'mail-out', direction: 'out', mode: 'execute', changedBy: 'admin-1', reasonCode: 'm4_go' });
    const got = s.get('mail-out', 'out');
    expect(got.mode).toBe('execute');
    expect(got.changedBy).toBe('admin-1');
    expect(got.reasonCode).toBe('m4_go');
  });

  it('kod powodu musi byc kodem technicznym (bez wolnego tekstu z PII)', () => {
    const s = new InMemoryConnectorSettings();
    expect(() =>
      s.set({ connector: 'x', direction: 'out', mode: 'draft', changedBy: 'a', reasonCode: 'Jan Kowalski jan@x.pl' }),
    ).toThrow(/reasonCode/);
  });
});

describe('okno pollingu (cisza nocna)', () => {
  it('07:00-18:30 Europe/Warsaw, w tym przejscie czasu letni/zimowy', () => {
    expect(isWithinPollingWindow(new Date('2026-11-30T05:59:59Z'))).toBe(false); // 06:59 CET
    expect(isWithinPollingWindow(new Date('2026-11-30T06:00:00Z'))).toBe(true); // 07:00 CET
    expect(isWithinPollingWindow(new Date('2026-11-30T17:29:00Z'))).toBe(true); // 18:29 CET
    expect(isWithinPollingWindow(new Date('2026-11-30T17:30:00Z'))).toBe(false); // 18:30 CET
    expect(isWithinPollingWindow(new Date('2026-07-15T05:00:00Z'))).toBe(true); // 07:00 CEST
    expect(isWithinPollingWindow(new Date('2026-07-15T04:59:00Z'))).toBe(false); // 06:59 CEST
  });
});

describe('nagrania transportu', () => {
  const real: HttpTransport = {
    async request(req: HttpRequest): Promise<HttpResponse> {
      return { status: 200, headers: { 'x-a': '1' }, body: JSON.stringify({ path: req.path }) };
    },
  };

  it('RecordingTransport zapisuje wymiany, a ReplayTransport odtwarza je bez sieci', async () => {
    const sink: RecordedExchange[] = [];
    const rec = new RecordingTransport(real, (e) => sink.push(e));
    await rec.request({ method: 'GET', path: '/a' });
    await rec.request({ method: 'GET', path: '/a' });
    await rec.request({ method: 'POST', path: '/b', body: '{"x":1}' });
    expect(sink).toHaveLength(3);

    const replay = new ReplayTransport(sink);
    const r1 = await replay.request({ method: 'GET', path: '/a' });
    expect(r1.status).toBe(200);
    expect(await replay.request({ method: 'POST', path: '/b', body: '{"x":1}' })).toMatchObject({ status: 200 });
  });

  it('ReplayTransport rzuca przy braku nagrania i przy wyczerpaniu kolejki', async () => {
    const replay = new ReplayTransport([
      { request: { method: 'GET', path: '/a' }, response: { status: 200, headers: {}, body: '{}' } },
    ]);
    await replay.request({ method: 'GET', path: '/a' });
    await expect(replay.request({ method: 'GET', path: '/a' })).rejects.toThrow(/brak nagrania/);
    await expect(replay.request({ method: 'GET', path: '/zzz' })).rejects.toThrow(/brak nagrania/);
  });

  it('nagranie nie zawiera naglowkow autoryzacji ani tokenow (scrub)', async () => {
    const sink: RecordedExchange[] = [];
    const t: HttpTransport = {
      async request() {
        return { status: 200, headers: { 'set-cookie': 'a=b', 'content-type': 'x' }, body: '{}' };
      },
    };
    const rec = new RecordingTransport(t, (e) => sink.push(e));
    await rec.request({ method: 'GET', path: '/a', headers: { authorization: 'Bearer SECRET', accept: 'x' } });
    const json = JSON.stringify(sink);
    expect(json).not.toContain('SECRET');
    expect(json).not.toContain('set-cookie');
    expect(sink[0]?.request.headers).toEqual({ accept: 'x' });
  });
});
