import { z } from 'zod';
import type { HttpResponse } from '@acos/connector-sdk';
import { KsefApiError, mapKsefError } from './errors.js';
import { createExportCrypto, sha256Base64 } from './export-crypto.js';
import type { ExportCrypto } from './export-crypto.js';
import { SlidingWindowLimiter, type RateGroup } from './rate-limiter.js';
import { unzip, type UnzipLimits } from './zip.js';
import type { X509Certificate, KeyObject } from 'node:crypto';

export type ExportSubjectType = 'Subject1' | 'Subject2' | 'Subject3' | 'SubjectAuthorized';
export type ExportDateType = 'Issue' | 'Invoicing' | 'PermanentStorage';

/** Maks. okres zapytania/eksportu: 100 dni (OpenAPI InvoiceQueryFilters.dateRange). */
export const MAX_WINDOW_MS = 100 * 86_400_000;

const pad = (n: number, w = 2): string => String(n).padStart(w, '0');

/** ms od epoki do ISO-8601 UTC bez uzycia Date (eslint zabrania new Date()). */
export function formatIsoUtc(ms: number): string {
  const days = Math.floor(ms / 86_400_000);
  const rem = ms - days * 86_400_000;
  // civil_from_days (H. Hinnant)
  const z0 = days + 719_468;
  const era = Math.floor(z0 / 146_097);
  const doe = z0 - era * 146_097;
  const yoe = Math.floor((doe - Math.floor(doe / 1460) + Math.floor(doe / 36_524) - Math.floor(doe / 146_096)) / 365);
  const doy = doe - (365 * yoe + Math.floor(yoe / 4) - Math.floor(yoe / 100));
  const mp = Math.floor((5 * doy + 2) / 153);
  const d = doy - Math.floor((153 * mp + 2) / 5) + 1;
  const m = mp < 10 ? mp + 3 : mp - 9;
  const y = yoe + era * 400 + (m <= 2 ? 1 : 0);
  const hh = Math.floor(rem / 3_600_000);
  const mm = Math.floor((rem % 3_600_000) / 60_000);
  const ss = Math.floor((rem % 60_000) / 1000);
  return `${pad(y, 4)}-${pad(m)}-${pad(d)}T${pad(hh)}:${pad(mm)}:${pad(ss)}.${pad(rem % 1000, 3)}Z`;
}

export interface ExportTask {
  subjectType: ExportSubjectType;
  dateType: ExportDateType;
  /** Instant ISO-8601 UTC. */
  from: string;
  to: string;
}

export interface ExportPlanInput {
  from: string;
  to: string;
  subjectTypes: readonly ExportSubjectType[];
  dateType?: ExportDateType;
}

export interface ExportPlan {
  tasks: ExportTask[];
  /** Min. liczba POST /invoices/exports (bez ciec isTruncated i ponowien). */
  minExportRequests: number;
  /** Min. czas (ms) wynikajacy z limitu godzinowego, przy pustym oknie limitera. */
  minDurationMs: number;
}

/**
 * Dzieli zakres na przylegajace okna <= 100 dni i kazde okno na typy podmiotow.
 * Kolejnosc: rosnaco po dacie, potem po typie podmiotu (jak w przykladzie MF o przyrostowym pobieraniu).
 */
export function planExports(input: ExportPlanInput, perHourLimit = 20): ExportPlan {
  const from = Date.parse(input.from);
  const to = Date.parse(input.to);
  if (Number.isNaN(from) || Number.isNaN(to) || to <= from) {
    throw new KsefApiError(mapKsefError(400, {}, 'ksef-export-plan', 'niepoprawny zakres eksportu'));
  }
  if (input.subjectTypes.length === 0) {
    throw new KsefApiError(mapKsefError(400, {}, 'ksef-export-plan', 'brak typow podmiotu'));
  }
  const tasks: ExportTask[] = [];
  for (let start = from; start < to; start += MAX_WINDOW_MS) {
    const end = Math.min(to, start + MAX_WINDOW_MS);
    for (const subjectType of input.subjectTypes) {
      tasks.push({ subjectType, dateType: input.dateType ?? 'PermanentStorage', from: formatIsoUtc(start), to: formatIsoUtc(end) });
    }
  }
  const n = tasks.length;
  return { tasks, minExportRequests: n, minDurationMs: n > perHourLimit ? Math.ceil(n / perHourLimit - 1) * 3_600_000 : 0 };
}

const Status = z.object({ code: z.number(), description: z.string().optional() });
const Part = z.object({
  ordinalNumber: z.number().int().min(1),
  partName: z.string(),
  method: z.string(),
  url: z.string(),
  partSize: z.number(),
  partHash: z.string(),
  encryptedPartSize: z.number(),
  encryptedPartHash: z.string(),
});
const StatusResponse = z.object({
  status: Status,
  package: z
    .object({
      invoiceCount: z.number(),
      size: z.number(),
      isTruncated: z.boolean(),
      parts: z.array(Part),
      lastIssueDate: z.string().nullish(),
      lastInvoicingDate: z.string().nullish(),
      lastPermanentStorageDate: z.string().nullish(),
    })
    .nullish(),
});
const Created = z.object({ referenceNumber: z.string() });
const Metadata = z.object({
  invoices: z.array(z.object({ ksefNumber: z.string() }).passthrough()),
});

export interface ExportedInvoice {
  ksefNumber: string;
  xml: string;
}

export interface ExportResult {
  invoices: ExportedInvoice[];
  /** Metadane z `_metadata.json` (typ InvoiceMetadata KSeF), zdeduplikowane po numerze KSeF. */
  metadata: Record<string, unknown>[];
  exports: number;
  truncatedContinuations: number;
  /** true gdy bieg przerwano przez `shouldContinue` (wynik zawiera tylko w pelni ukonczone zadania). */
  interrupted?: boolean;
}

/** Opcje pojedynczego biegu: guard sprawdzany przed kazdym zadaniem, kontynuacja i odpytaniem statusu. */
export interface ExportRunOptions {
  shouldContinue?: () => boolean;
}

/** Minimalny interfejs sesji: KsefApiSource.request. */
export interface AuthorizedRequester {
  request(req: { method: 'GET' | 'POST'; path: string; body?: string; headers?: Record<string, string> }): Promise<HttpResponse>;
}

/** Pobranie czesci paczki z podpisanego URL (bez tokenu; limity API nie obowiazuja). */
export type PartDownloader = (url: string, method: string) => Promise<Buffer>;

export interface ExportRunnerOptions {
  api: AuthorizedRequester;
  limiter: SlidingWindowLimiter;
  /** Certyfikat/klucz MF (SymmetricKeyEncryption). */
  mfPublic: X509Certificate | KeyObject;
  download: PartDownloader;
  sleep: (ms: number) => Promise<void>;
  /** Odstep miedzy odpytaniami statusu eksportu (domyslnie 3000 ms). */
  pollIntervalMs?: number;
  /** Maks. liczba odpytan statusu na jeden eksport (domyslnie 200). */
  maxPolls?: number;
  /** Maks. liczba ponowien po 429 na jedno zadanie (domyslnie 5). */
  maxRetries?: number;
  unzipLimits?: UnzipLimits;
  correlationId?: () => string;
  /** Maks. liczba kontynuacji (isTruncated) na jedno zadanie (domyslnie 200); ochrona przed petla przy bledzie daty kontynuacji. */
  maxContinuations?: number;
  /** Tylko podmiot/okno; wartosc domyslna true: HWM wg zalecen MF dla pobierania przyrostowego. */
  restrictToHwm?: boolean;
}

function fail(status: number, cid: string, what: string): never {
  throw new KsefApiError(mapKsefError(status, {}, cid, what));
}

/** Wykonawca planu eksportu: POST /invoices/exports, status, pobranie, AES, unzip, deduplikacja. */
export class KsefExportRunner {
  private seq = 0;
  constructor(private readonly o: ExportRunnerOptions) {}

  private cid(): string {
    return this.o.correlationId?.() ?? `ksef-export-${++this.seq}`;
  }

  /** Zadanie z limiterem i obsluga 429 (Retry-After) z ograniczona liczba ponowien. */
  private async call(group: RateGroup, req: Parameters<AuthorizedRequester['request']>[0], what: string): Promise<HttpResponse> {
    const max = this.o.maxRetries ?? 5;
    for (let attempt = 0; ; attempt++) {
      await this.o.limiter.acquire(group);
      const res = await this.o.api.request(req);
      if (res.status !== 429) return res;
      const retry = Number(res.headers['retry-after']);
      this.o.limiter.block(group, Number.isFinite(retry) && retry > 0 ? retry : 30);
      if (attempt + 1 >= max) throw new KsefApiError(mapKsefError(429, res.headers, this.cid(), what));
    }
  }

  async run(plan: ExportPlan, opts: ExportRunOptions = {}): Promise<ExportResult> {
    const go = opts.shouldContinue ?? (() => true);
    let interrupted = false;
    const byNumber = new Map<string, string>();
    const meta = new Map<string, Record<string, unknown>>();
    let exports = 0;
    let continuations = 0;
    outer: for (const task of plan.tasks) {
      let from = task.from;
      const taskStartContinuations = continuations;
      const taskXml = new Map<string, string>();
      const taskMeta = new Map<string, Record<string, unknown>>();
      for (;;) {
        if (!go()) {
          interrupted = true;
          break outer;
        }
        const pkg = await this.exportOnce({ ...task, from }, go);
        if (pkg === null) {
          interrupted = true;
          break outer;
        }
        exports++;
        for (const [k, v] of pkg.xml) taskXml.set(k, v);
        for (const m of pkg.metadata) taskMeta.set(String(m['ksefNumber']), m);
        if (!pkg.truncatedNext) break;
        // Porownanie po instancie (nie po napisie): ".000Z" vs "Z" lub data wsteczna dawalyby nieskonczona petle eksportow.
        const nextMs = Date.parse(pkg.truncatedNext);
        if (Number.isNaN(nextMs) || nextMs <= Date.parse(from)) fail(502, this.cid(), 'eksport ucięty bez postepu daty');
        // Kontynuacja od momentu >= konca zadania nie ma sensu (zakres pusty): zadanie jest kompletne.
        if (nextMs >= Date.parse(task.to)) break;
        if (continuations - taskStartContinuations >= (this.o.maxContinuations ?? 200)) fail(502, this.cid(), 'eksport przekroczyl limit kontynuacji');
        continuations++;
        from = pkg.truncatedNext;
      }
      // Zadanie wchodzi do wyniku dopiero w calosci (przerwane w polowie kontynuacji jest odrzucane).
      for (const [k, v] of taskXml) byNumber.set(k, v);
      for (const [k, m] of taskMeta) meta.set(k, m);
    }
    return {
      invoices: [...byNumber].map(([ksefNumber, xml]) => ({ ksefNumber, xml })),
      metadata: [...meta.values()],
      exports,
      truncatedContinuations: continuations,
      ...(interrupted ? { interrupted: true } : {}),
    };
  }

  private async exportOnce(t: ExportTask, go: () => boolean): Promise<{ xml: Map<string, string>; metadata: Record<string, unknown>[]; truncatedNext: string | null } | null> {
    const crypto: ExportCrypto = createExportCrypto(this.o.mfPublic);
    const res = await this.call(
      'invoiceExport',
      {
        method: 'POST',
        path: '/invoices/exports',
        body: JSON.stringify({
          encryption: crypto.encryption,
          compressionType: 'Zip',
          filters: {
            subjectType: t.subjectType,
            dateRange: {
              dateType: t.dateType,
              from: t.from,
              to: t.to,
              ...(t.dateType === 'PermanentStorage' && (this.o.restrictToHwm ?? true) ? { restrictToPermanentStorageHwmDate: true } : {}),
            },
          },
        }),
      },
      'eksport paczki',
    );
    if (res.status !== 201 && res.status !== 200) throw new KsefApiError(mapKsefError(res.status, res.headers, this.cid(), 'eksport paczki'));
    const ref = Created.parse(JSON.parse(res.body)).referenceNumber;
    if (!/^[0-9A-Za-z-]{36}$/.test(ref)) fail(502, this.cid(), 'niepoprawny numer eksportu');

    const poll = this.o.pollIntervalMs ?? 3000;
    const maxPolls = this.o.maxPolls ?? 200;
    for (let i = 0; i < maxPolls; i++) {
      if (!go()) return null;
      const sres = await this.call('invoiceExportStatus', { method: 'GET', path: `/invoices/exports/${ref}` }, 'status eksportu');
      if (sres.status < 200 || sres.status >= 300) throw new KsefApiError(mapKsefError(sres.status, sres.headers, this.cid(), 'status eksportu'));
      const st = StatusResponse.safeParse(JSON.parse(sres.body));
      if (!st.success) fail(502, this.cid(), 'status eksportu: odpowiedz niezgodna ze schematem');
      const code = st.data.status.code;
      if (code === 100) {
        await this.o.sleep(poll);
        continue;
      }
      if (code === 200 && st.data.package) return this.collect(st.data.package, crypto, t);
      if (code === 210) fail(404, this.cid(), 'eksport wygasl');
      if (code === 550 || code === 500) fail(503, this.cid(), `eksport przerwany przez system (status ${code})`);
      fail(422, this.cid(), `eksport odrzucony (status ${code})`);
    }
    return fail(503, this.cid(), 'eksport nie zakonczyl sie w limicie odpytan');
  }

  private async collect(
    pkg: NonNullable<z.infer<typeof StatusResponse>['package']>,
    crypto: ExportCrypto,
    t: ExportTask,
  ): Promise<{ xml: Map<string, string>; metadata: Record<string, unknown>[]; truncatedNext: string | null }> {
    const parts = [...pkg.parts].sort((a, b) => a.ordinalNumber - b.ordinalNumber);
    const plain: Buffer[] = [];
    for (const p of parts) {
      if (p.method !== 'GET') fail(502, this.cid(), 'nieobslugiwana metoda pobrania czesci');
      const enc = await this.o.download(p.url, p.method);
      if (enc.length !== p.encryptedPartSize || sha256Base64(enc) !== p.encryptedPartHash) {
        fail(502, this.cid(), `czesc ${p.ordinalNumber}: niezgodny skrot lub rozmiar zaszyfrowanej czesci`);
      }
      let dec: Buffer;
      try {
        dec = crypto.decryptPart(enc);
      } catch {
        return fail(422, this.cid(), `czesc ${p.ordinalNumber}: blad odszyfrowania`);
      }
      if (dec.length !== p.partSize || sha256Base64(dec) !== p.partHash) {
        fail(502, this.cid(), `czesc ${p.ordinalNumber}: niezgodny skrot lub rozmiar po odszyfrowaniu`);
      }
      plain.push(dec);
    }
    const xml = new Map<string, string>();
    let metadata: Record<string, unknown>[] = [];
    const entries = pkg.parts.length === 0 ? [] : unzip(Buffer.concat(plain), this.o.unzipLimits);
    for (const e of entries) {
      if (e.name === '_metadata.json') {
        const m = Metadata.safeParse(JSON.parse(e.data.toString('utf8')));
        if (!m.success) fail(502, this.cid(), '_metadata.json niezgodny ze schematem');
        metadata = m.data.invoices as Record<string, unknown>[];
      } else if (e.name.endsWith('.xml')) {
        xml.set(e.name.slice(0, -4), e.data.toString('utf8'));
      }
    }
    if (xml.size !== pkg.invoiceCount) fail(502, this.cid(), 'liczba faktur w paczce niezgodna ze statusem');
    let next: string | null = null;
    if (pkg.isTruncated) {
      const last =
        t.dateType === 'Issue' ? pkg.lastIssueDate : t.dateType === 'Invoicing' ? pkg.lastInvoicingDate : pkg.lastPermanentStorageDate;
      if (!last) fail(502, this.cid(), 'eksport ucięty bez daty kontynuacji');
      // lastIssueDate to sama data: kontynuacja od poczatku tego dnia UTC (duplikaty usuwa deduplikacja po numerze KSeF).
      next = t.dateType === 'Issue' && last.length === 10 ? `${last}T00:00:00.000Z` : last;
    }
    return { xml, metadata, truncatedNext: next };
  }
}

/** Dopasowanie hosta URL do allowlisty: "host" (dokladnie) albo "*.domena" (dowolna poddomena). */
export function isHostAllowed(url: string, allowed: readonly string[]): boolean {
  let host: string;
  try {
    host = new URL(url).hostname.toLowerCase();
  } catch {
    return false;
  }
  return allowed.some((a) => {
    const p = a.trim().toLowerCase();
    return p.startsWith('*.') ? host.endsWith(p.slice(1)) && host.length > p.length - 1 : host === p;
  });
}

/** Domyslny downloader na fetch: tylko https, bez przekierowan, timeout, limit rozmiaru czesci (50 MB + zapas) egzekwowany podczas odczytu. */
export function createFetchPartDownloader(
  fetchImpl: typeof fetch = fetch,
  maxBytes = 64 * 1024 ** 2,
  timeoutMs = 120_000,
  allowedHosts?: readonly string[],
): PartDownloader {
  return async (url, method) => {
    if (!url.startsWith('https://')) throw new Error('pobranie czesci paczki wymaga https');
    if (allowedHosts && allowedHosts.length > 0 && !isHostAllowed(url, allowedHosts)) throw new Error('host czesci paczki spoza allowlisty');
    const res = await fetchImpl(url, { method, redirect: 'error', signal: AbortSignal.timeout(timeoutMs) });
    if (!res.ok) throw new KsefApiError(mapKsefError(res.status, {}, 'ksef-part', 'pobranie czesci paczki'));
    const declared = Number(res.headers.get('content-length'));
    if (Number.isFinite(declared) && declared > maxBytes) throw new Error('czesc paczki przekracza limit rozmiaru');
    if (!res.body) {
      const buf = Buffer.from(await res.arrayBuffer());
      if (buf.length > maxBytes) throw new Error('czesc paczki przekracza limit rozmiaru');
      return buf;
    }
    const chunks: Buffer[] = [];
    let total = 0;
    const reader = res.body.getReader();
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.length;
      if (total > maxBytes) {
        await reader.cancel();
        throw new Error('czesc paczki przekracza limit rozmiaru');
      }
      chunks.push(Buffer.from(value));
    }
    return Buffer.concat(chunks);
  };
}
