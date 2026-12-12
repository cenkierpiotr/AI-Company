import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { describe, expect, it } from 'vitest';

const SRC = readFileSync(new URL('../public/sw.js', import.meta.url), 'utf8');

type Handler = (e: Record<string, unknown>) => void;

function load() {
  const handlers: Record<string, Handler> = {};
  const shown: { title: string; options: Record<string, unknown> }[] = [];
  const opened: string[] = [];
  const self = {
    addEventListener: (t: string, h: Handler) => (handlers[t] = h),
    registration: { showNotification: async (title: string, options: Record<string, unknown>) => void shown.push({ title, options }) },
    clients: {
      matchAll: async () => [],
      openWindow: async (u: string) => void opened.push(u),
    },
    location: { origin: 'https://acos.example' },
    skipWaiting: () => undefined,
  };
  runInNewContext(SRC, { self, URL, JSON });
  return { handlers, shown, opened };
}

const pushEvent = (data: unknown) => {
  const waits: Promise<unknown>[] = [];
  return { e: { data: { json: () => data }, waitUntil: (p: Promise<unknown>) => waits.push(p) }, waits };
};

describe('service worker (public/sw.js)', () => {
  it('pokazuje ogolne powiadomienie i NIE wyswietla tresci z payloadu', async () => {
    const { handlers, shown } = load();
    const { e, waits } = pushEvent({ kind: 'approval', ref: 'approval:1', url: '/inbox', body: 'TAJNA TRESC' });
    handlers['push']!(e);
    await Promise.all(waits);
    expect(shown).toHaveLength(1);
    expect(JSON.stringify(shown[0])).not.toContain('TAJNA');
    expect(shown[0]!.options['data']).toEqual({ url: '/inbox' });
  });

  it('odrzuca zewnetrzny url z payloadu i zastepuje go /inbox', async () => {
    const { handlers, shown } = load();
    for (const url of ['https://evil.example/x', '//evil.example', 'javascript:alert(1)', 5]) {
      const { e, waits } = pushEvent({ kind: 'approval', ref: 'r', url });
      handlers['push']!(e);
      await Promise.all(waits);
    }
    expect(shown.map((s) => (s.options['data'] as { url: string }).url)).toEqual(['/inbox', '/inbox', '/inbox', '/inbox']);
  });

  it('push bez poprawnego JSON nadal pokazuje ogolne powiadomienie', async () => {
    const { handlers, shown } = load();
    const waits: Promise<unknown>[] = [];
    handlers['push']!({ data: { json: () => { throw new Error('bad'); } }, waitUntil: (p: Promise<unknown>) => waits.push(p) });
    await Promise.all(waits);
    expect(shown).toHaveLength(1);
  });

  it('klikniecie otwiera okno pod bezpiecznym adresem', async () => {
    const { handlers, opened } = load();
    const waits: Promise<unknown>[] = [];
    let closed = false;
    handlers['notificationclick']!({
      notification: { data: { url: '/inbox' }, close: () => (closed = true) },
      waitUntil: (p: Promise<unknown>) => waits.push(p),
    });
    await Promise.all(waits);
    expect(closed).toBe(true);
    expect(opened).toEqual(['/inbox']);
  });
});
