import { createHash } from 'node:crypto';
import type { KillSwitchStore } from '../safety/kill-switch.js';
import { type CheckResult, type CounterpartyStore, type CounterpartyStatus, hashNip } from './counterparty-store.js';
import { type MppConfig, isMpp } from './mpp-rules.js';
import type { PaymentSettings } from './payment-settings.js';

export interface WhitelistPort {
  checkAccount(nip: string, account: string, date: string): Promise<boolean>;
}
export interface ViesPort {
  check(countryCode: string, vatNumber: string): Promise<{ valid: boolean; name: string | null }>;
}
export interface GusPort {
  byNip(nip: string): Promise<{ name: string; status: 'active' | 'inactive' } | null>;
}

export interface VendorCheckInput {
  nip: string;
  countryCode: string;
  /** Rachunek NRB (tylko PL, wymagany powyzej progu). */
  account?: string;
  grossMinor: number;
  currency: string;
  gtu: readonly string[];
  /** Data platnosci YYYY-MM-DD. */
  paymentDate: string;
}

export interface VendorCheckDeps {
  whitelist: WhitelistPort;
  vies: ViesPort;
  gus: GusPort;
  store: CounterpartyStore;
  killSwitch: KillSwitchStore;
  settings: PaymentSettings;
  mpp: MppConfig;
  now: () => Date;
  cacheTtlMs?: number;
  timeoutMs?: number;
}

const DAY_MS = 24 * 3600 * 1000;

class Timeout extends Error {}

function withTimeout<T>(p: Promise<T>, ms: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const t = setTimeout(() => reject(new Timeout('timeout')), ms);
    p.then(
      (v) => {
        clearTimeout(t);
        resolve(v);
      },
      (e: unknown) => {
        clearTimeout(t);
        reject(e instanceof Error ? e : new Error(String(e)));
      },
    );
  });
}

function fingerprint(i: VendorCheckInput, thr: number): string {
  const acct = i.account ? createHash('sha256').update(i.account.replace(/\D/g, '')).digest('hex') : '';
  return createHash('sha256').update([acct, i.paymentDate, i.countryCode, thr, i.grossMinor > thr ? 1 : 0].join('|')).digest('hex');
}

function worst(a: CounterpartyStatus, b: CounterpartyStatus): CounterpartyStatus {
  const rank = { ok: 0, needs_attention: 1, blocked: 2 } as const;
  return rank[b] > rank[a] ? b : a;
}

/**
 * Weryfikacja kontrahenta. Awaria dowolnej wymaganej uslugi (timeout, 5xx, kill-switch)
 * daje needs_attention, nigdy ciche przepuszczenie. Wyniki z awarii nie sa cache'owane.
 */
export async function checkVendor(i: VendorCheckInput, d: VendorCheckDeps): Promise<CheckResult> {
  const nipHash = hashNip(i.nip);
  const now = d.now();
  const ttl = d.cacheTtlMs ?? DAY_MS;
  const timeout = d.timeoutMs ?? 10_000;
  const fp = fingerprint(i, d.settings.whitelistThresholdMinor);
  const mpp = isMpp(i, d.mpp);

  const cached = await d.store.get(nipHash);
  if (cached && cached.result.fingerprint === fp && now.getTime() - cached.checkedAt.getTime() < ttl) {
    return cached.result;
  }

  const active = await d.killSwitch.listActive();
  const killed = (id: string): boolean => active.some((r) => r.scope === 'global' || (r.scope === 'connector' && r.targetId === id));

  let status: CounterpartyStatus = 'ok';
  const reasons: string[] = [];
  let degraded = false;
  let name: string | null = null;
  const fail = (code: string): void => {
    status = worst(status, 'needs_attention');
    reasons.push(code);
    degraded = true;
  };
  const block = (code: string): void => {
    status = worst(status, 'blocked');
    reasons.push(code);
  };

  const run = async <T>(connector: string, fn: () => Promise<T>): Promise<T | undefined> => {
    if (killed(connector)) {
      fail(`${connector.toUpperCase()}_KILL_SWITCH`);
      return undefined;
    }
    try {
      return await withTimeout(fn(), timeout);
    } catch (e) {
      fail(e instanceof Timeout ? `${connector.toUpperCase()}_TIMEOUT` : `${connector.toUpperCase()}_UNAVAILABLE`);
      return undefined;
    }
  };

  if (i.countryCode === 'PL') {
    const gus = await run('gus', () => d.gus.byNip(i.nip));
    if (gus === null) block('GUS_NOT_FOUND');
    else if (gus) {
      name = gus.name;
      if (gus.status === 'inactive') block('GUS_INACTIVE');
    }
    if (i.grossMinor > d.settings.whitelistThresholdMinor) {
      if (!i.account) {
        status = worst(status, 'needs_attention');
        reasons.push('WHITELIST_ACCOUNT_MISSING');
      } else {
        const on = await run('whitelist', () => d.whitelist.checkAccount(i.nip, i.account as string, i.paymentDate));
        if (on === false) block('WHITELIST_ACCOUNT_NOT_LISTED');
      }
    }
  } else {
    const v = await run('vies', () => d.vies.check(i.countryCode, i.nip));
    if (v) {
      name = v.name;
      if (!v.valid) block('VIES_INVALID');
    }
  }

  const result: CheckResult = { status, reasons, mpp, fingerprint: fp };
  if (!degraded) await d.store.save({ nipHash, countryCode: i.countryCode, name, status, checkedAt: now, result });
  return result;
}
