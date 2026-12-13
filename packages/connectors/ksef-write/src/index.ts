// M6-T03: zapis do KSeF (wysylka faktury, UPO, korekta). Wolany WYLACZNIE z handlera cmd.ksef.send w core
// (egzekwuje to test statyczny). Bez zatwierdzenia czlowieka i trybu execute nic nie wychodzi.
import { createHash } from 'node:crypto';
import { assertMode, type Connector, type ModeGates } from '@acos/connector-sdk';
import type { BlobStore } from '@acos/storage';

export type KsefWriteErrorCode = 'NOT_APPROVED' | 'NIGHT_QUIET' | 'UNKNOWN_SUBMISSION' | 'ALREADY_CORRECTED' | 'REJECTED' | 'NO_TOKEN' | 'PROCESSING_TIMEOUT';

export class KsefWriteError extends Error {
  constructor(
    readonly code: KsefWriteErrorCode,
    message?: string,
  ) {
    super(message ?? code);
    this.name = 'KsefWriteError';
  }
}

/** Port sekretow: token KSeF zapisu jest pobierany tylko tu, nigdy nie trafia do logow ani audytu. */
export interface SecretStore {
  get(name: string): Promise<string | null>;
}

export class MapSecretStore implements SecretStore {
  constructor(private readonly m: Record<string, string>) {}
  async get(name: string) {
    return this.m[name] ?? null;
  }
}

export interface KsefSendRequest {
  /** Id szkicu faktury w systemie (nie numer KSeF). */
  invoiceRef: string;
  xml: string;
  /** Zatwierdzenie czlowieka (person id); bez niego wysylka jest niemozliwa. */
  approvedBy: string | null;
  /** Dla korekty: id oryginalnej wysylki. */
  corrects?: string;
}

export interface KsefSubmission {
  id: string;
  kind: 'invoice' | 'correction';
  invoiceRef: string;
  ksefNumber: string;
  upoBlobKey: string;
  upoSha256: string;
  correctsId: string | null;
  reused: boolean;
}

/** Transport do KSeF (produkcja: HTTP; testy: FakeKsefWriteServer). */
export interface KsefWriteTransport {
  submit(token: string, xml: string, idempotencyKey: string): Promise<{ ksefNumber: string; upoXml: string; reused: boolean }>;
}

export class FakeKsefWriteServer implements KsefWriteTransport {
  readonly accepted = new Map<string, { ksefNumber: string; upoXml: string }>();
  calls = 0;
  rejectNext = false;
  async submit(token: string, xml: string, key: string) {
    if (token.length === 0) throw new KsefWriteError('NO_TOKEN');
    const prior = this.accepted.get(key);
    if (prior !== undefined) return { ...prior, reused: true };
    if (this.rejectNext) {
      this.rejectNext = false;
      throw new KsefWriteError('REJECTED', 'schemat odrzucony');
    }
    this.calls += 1;
    const ksefNumber = `FAKE-KSEF-${this.calls}`;
    const upoXml = `<UPO><Numer>${ksefNumber}</Numer><Hash>${createHash('sha256').update(xml).digest('hex')}</Hash></UPO>`;
    const rec = { ksefNumber, upoXml };
    this.accepted.set(key, rec);
    return { ...rec, reused: false };
  }
}

export interface KsefWritePort {
  submitInvoice(req: KsefSendRequest): Promise<KsefSubmission>;
}

export function ksefIdempotencyKey(invoiceRef: string, xml: string, corrects?: string): string {
  return createHash('sha256').update(`ksef|${invoiceRef}|${corrects ?? ''}|${createHash('sha256').update(xml).digest('hex')}`).digest('hex');
}

/** Cisza nocna 19:00-06:55 liczona w Europe/Warsaw niezaleznie od TZ procesu. */
function isNightWarsaw(now: Date): boolean {
  const parts = new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Warsaw', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(now);
  const min = Number(parts.find((p) => p.type === 'hour')?.value) * 60 + Number(parts.find((p) => p.type === 'minute')?.value);
  return min >= 19 * 60 || min < 6 * 60 + 55;
}

export class KsefWriteConnector implements Connector, KsefWritePort {
  readonly name = 'ksef-write';
  readonly direction = 'out' as const;
  readonly mode = 'execute' as const;
  readonly submissions = new Map<string, KsefSubmission>();
  /** original id -> id korekty (`compensatedBy`). */
  readonly compensatedBy = new Map<string, string>();
  private readonly byKey = new Map<string, string>();
  private seq = 0;

  constructor(
    gates: ModeGates,
    private readonly o: {
      transport: KsefWriteTransport;
      secrets: SecretStore;
      blobs: BlobStore;
      clock: { now(): Date };
    },
  ) {
    assertMode(this.direction, this.mode, gates);
  }

  async submitInvoice(req: KsefSendRequest): Promise<KsefSubmission> {
    if (req.approvedBy === null || req.approvedBy.length === 0) throw new KsefWriteError('NOT_APPROVED');
    if (isNightWarsaw(this.o.clock.now())) throw new KsefWriteError('NIGHT_QUIET', 'cisza nocna 19:00-06:55');
    if (req.corrects !== undefined) {
      if (!this.submissions.has(req.corrects)) throw new KsefWriteError('UNKNOWN_SUBMISSION');
      if (this.compensatedBy.has(req.corrects)) throw new KsefWriteError('ALREADY_CORRECTED');
    }
    const key = ksefIdempotencyKey(req.invoiceRef, req.xml, req.corrects);
    const prior = this.byKey.get(key);
    if (prior !== undefined) {
      const s = this.submissions.get(prior);
      if (s !== undefined) return { ...s, reused: true };
    }
    const token = await this.o.secrets.get('ksef_write_token');
    if (token === null) throw new KsefWriteError('NO_TOKEN');
    const r = await this.o.transport.submit(token, req.xml, key);
    const id = `ksefsub-${++this.seq}`;
    const upo = Buffer.from(r.upoXml, 'utf8');
    const upoBlobKey = `ksef/upo/${id}.xml`;
    await this.o.blobs.put(upoBlobKey, upo, { contentType: 'application/xml' });
    const head = await this.o.blobs.head(upoBlobKey);
    const sub: KsefSubmission = {
      id,
      kind: req.corrects === undefined ? 'invoice' : 'correction',
      invoiceRef: req.invoiceRef,
      ksefNumber: r.ksefNumber,
      upoBlobKey,
      upoSha256: head?.sha256 ?? createHash('sha256').update(upo).digest('hex'),
      correctsId: req.corrects ?? null,
      reused: r.reused,
    };
    this.submissions.set(id, sub);
    this.byKey.set(key, id);
    if (req.corrects !== undefined) this.compensatedBy.set(req.corrects, id);
    return sub;
  }
}

export * from './fa3-check.js';
export * from './http-transport.js';
export { connectorManifest } from './manifest.js';
