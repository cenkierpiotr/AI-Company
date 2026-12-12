import { createHmac, timingSafeEqual } from 'node:crypto';
import type { Clock } from '@acos/contracts';

// M4-T02: normalizacja adresu, HMAC, lista wykluczen, zgody, token wypisania, STOP.
// Fail closed: blad magazynu listy wykluczen = odmowa. Czyste, bez I/O (magazyny wstrzykiwane).

export type LegalBasis = 'consent' | 'legitimate_interest';

export function normalizeEmail(raw: string): string {
  const s = raw.trim().toLowerCase();
  const at = s.lastIndexOf('@');
  if (at <= 0 || at === s.length - 1) throw new Error('invalid email');
  let local = s.slice(0, at);
  const domain = s.slice(at + 1);
  const plus = local.indexOf('+');
  if (plus >= 0) local = local.slice(0, plus);
  if (local.length === 0) throw new Error('invalid email');
  return `${local}@${domain}`;
}

export function emailHmac(key: Buffer, email: string): string {
  return createHmac('sha256', key).update(normalizeEmail(email)).digest('hex');
}

export interface SuppressionStore {
  has(emailHash: string): Promise<boolean>;
  add(emailHash: string, reason: string): Promise<void>;
}

export class InMemorySuppressionList implements SuppressionStore {
  private readonly set = new Map<string, string>();
  async has(h: string): Promise<boolean> {
    return this.set.has(h);
  }
  async add(h: string, reason: string): Promise<void> {
    if (!this.set.has(h)) this.set.set(h, reason);
  }
}

export interface ConsentStore {
  grant(emailHash: string, purpose: string, evidenceRef: string, at: Date): Promise<void>;
  withdraw(emailHash: string, purpose: string, at: Date): Promise<void>;
  withdrawAll(emailHash: string, at: Date): Promise<void>;
  isActive(emailHash: string, purpose: string): Promise<boolean>;
}

export class InMemoryConsentStore implements ConsentStore {
  private readonly rows = new Map<string, { evidenceRef: string; at: Date; withdrawnAt: Date | null }>();
  private k(h: string, p: string): string {
    return `${h}|${p}`;
  }
  async grant(h: string, p: string, evidenceRef: string, at: Date): Promise<void> {
    this.rows.set(this.k(h, p), { evidenceRef, at, withdrawnAt: null });
  }
  async withdraw(h: string, p: string, at: Date): Promise<void> {
    const r = this.rows.get(this.k(h, p));
    if (r && !r.withdrawnAt) r.withdrawnAt = at;
  }
  async withdrawAll(h: string, at: Date): Promise<void> {
    for (const [key, r] of this.rows) if (key.startsWith(`${h}|`) && !r.withdrawnAt) r.withdrawnAt = at;
  }
  async isActive(h: string, p: string): Promise<boolean> {
    const r = this.rows.get(this.k(h, p));
    return !!r && !r.withdrawnAt;
  }
}

export type GateReason = 'ok' | 'suppressed' | 'no_legal_basis' | 'consent_missing' | 'suppression_unavailable';
export interface GateDecision {
  allowed: boolean;
  reason: GateReason;
}
export interface GateRequest {
  email: string;
  basis: LegalBasis | undefined;
  purpose: string;
}

export class ConsentGate {
  constructor(
    private readonly deps: { key: Buffer; suppression: SuppressionStore; consents: ConsentStore; clock: Clock },
  ) {}

  async check(req: GateRequest): Promise<GateDecision> {
    let hash: string;
    try {
      hash = emailHmac(this.deps.key, req.email);
    } catch {
      return { allowed: false, reason: 'no_legal_basis' };
    }
    try {
      if (await this.deps.suppression.has(hash)) return { allowed: false, reason: 'suppressed' };
    } catch {
      return { allowed: false, reason: 'suppression_unavailable' };
    }
    if (req.basis !== 'consent' && req.basis !== 'legitimate_interest') {
      return { allowed: false, reason: 'no_legal_basis' };
    }
    if (req.basis === 'consent') {
      let active = false;
      try {
        active = await this.deps.consents.isActive(hash, req.purpose);
      } catch {
        active = false;
      }
      if (!active) return { allowed: false, reason: 'consent_missing' };
    }
    return { allowed: true, reason: 'ok' };
  }

  async unsubscribe(token: string, reason: string): Promise<boolean> {
    const hash = verifyUnsubscribeToken(this.deps.key, token);
    if (!hash) return false;
    await this.deps.suppression.add(hash, reason);
    await this.deps.consents.withdrawAll(hash, this.deps.clock.now());
    return true;
  }
}

// Token: "<hash>.<sig>"; hash to HMAC adresu (bez adresu w czystej postaci), sig to HMAC(hash) z prefiksem domenowym.
function sign(key: Buffer, hash: string): string {
  return createHmac('sha256', key).update(`unsub:${hash}`).digest('hex');
}

export function issueUnsubscribeToken(key: Buffer, email: string): string {
  const hash = emailHmac(key, email);
  return `${hash}.${sign(key, hash)}`;
}

export function verifyUnsubscribeToken(key: Buffer, token: string): string | null {
  const m = /^([0-9a-f]{64})\.([0-9a-f]{64})$/.exec(token);
  if (!m) return null;
  const hash = m[1] as string;
  const sig = Buffer.from(m[2] as string, 'hex');
  const expected = Buffer.from(sign(key, hash), 'hex');
  if (sig.length !== expected.length || !timingSafeEqual(sig, expected)) return null;
  return hash;
}

const STOP_WORDS = new Set(['stop', 'wypisz mnie', 'wypisz', 'rezygnuje', 'rezygnuję', 'unsubscribe', 'nie chce wiecej', 'nie chcę więcej']);

export function isStopReply(text: string): boolean {
  const s = text
    .trim()
    .toLowerCase()
    .replace(/[.!?,;]+$/g, '')
    .trim();
  return STOP_WORDS.has(s);
}
