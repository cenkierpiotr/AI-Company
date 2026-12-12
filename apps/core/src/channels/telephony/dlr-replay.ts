import { createHash } from 'node:crypto';
import type { Clock } from '@acos/contracts';

// R-02 (wave41, pkt 10): ochrona webhooka DLR przed replayem.
// Dedup identyfikatora zdarzenia (skrot kanal + query bez tokenu + body) z TTL i limitem rozmiaru,
// oraz opcjonalny naglowek x-acos-dlr-timestamp z oknem czasu (brak naglowka = zgodnosc wsteczna).
export const DLR_TIMESTAMP_HEADER = 'x-acos-dlr-timestamp';

export interface DlrReplayOptions {
  ttlMs?: number;
  maxEntries?: number;
  windowMs?: number;
}

export type DlrReplayVerdict = 'ok' | 'stale_timestamp' | 'replay';

export class DlrReplayGuard {
  private readonly seen = new Map<string, number>();
  private readonly ttlMs: number;
  private readonly maxEntries: number;
  private readonly windowMs: number;

  constructor(
    private readonly clock: Clock,
    opts: DlrReplayOptions = {},
  ) {
    this.ttlMs = opts.ttlMs ?? 10 * 60_000;
    this.maxEntries = opts.maxEntries ?? 10_000;
    this.windowMs = opts.windowMs ?? 5 * 60_000;
  }

  static eventId(channel: string, query: unknown, raw: string): string {
    const q = { ...((query as Record<string, unknown> | undefined) ?? {}) };
    delete q['t'];
    const qs = Object.keys(q)
      .sort()
      .map((k) => `${k}=${String(q[k])}`)
      .join('&');
    return createHash('sha256').update(`${channel}\n${qs}\n${raw}`).digest('hex');
  }

  // timestamp: wartosc naglowka (sekundy lub ms epoch); undefined = brak (pomijane).
  check(eventId: string, timestamp: string | undefined): DlrReplayVerdict {
    const now = this.clock.nowMs();
    if (timestamp !== undefined) {
      const n = Number(timestamp);
      if (!Number.isFinite(n) || n <= 0) return 'stale_timestamp';
      const ts = n < 1e11 ? n * 1000 : n;
      if (Math.abs(now - ts) > this.windowMs) return 'stale_timestamp';
    }
    const exp = this.seen.get(eventId);
    if (exp !== undefined && exp > now) return 'replay';
    this.seen.delete(eventId);
    this.evict(now);
    this.seen.set(eventId, now + this.ttlMs);
    return 'ok';
  }

  // Zwolnienie identyfikatora po nieudanym przetwarzaniu: ponowienie od dostawcy nie moze byc odrzucone jako duplikat.
  release(eventId: string): void {
    this.seen.delete(eventId);
  }

  get size(): number {
    return this.seen.size;
  }

  private evict(now: number): void {
    if (this.seen.size < this.maxEntries) return;
    // TTL jest stale, wiec kolejnosc wstawiania = kolejnosc wygasania: zdejmujemy wygasle z przodu (O(k), bez pelnego skanu).
    for (const [k, exp] of this.seen) {
      if (exp > now) break;
      this.seen.delete(k);
    }
    while (this.seen.size >= this.maxEntries) {
      const first = this.seen.keys().next();
      if (first.done) break;
      this.seen.delete(first.value);
    }
  }
}
