import { randomUUID } from 'node:crypto';
import type { Clock } from '@acos/contracts';
import { STATUTORY_RETENTION_MINIMUMS } from '../compliance/retention-minimums.js';
import type { ErasureRefusal, ErasureRefusalStore } from './store.js';

type Env = Record<string, string | undefined>;
const DAY_MS = 86_400_000;

/** Modul domyslnie WYLACZONY: tylko jawne ACOS_ERASURE_REGISTRY_ENABLED=1. */
/** Rejestr odmow art. 17 jest domyslnie WLACZONY; wylaczenie tylko jawnym opt-outem (0, false, off, no). */
export const isErasureRegistryEnabled = (env: Env): boolean => {
  const v = env['ACOS_ERASURE_REGISTRY_ENABLED']?.trim().toLowerCase();
  return !(v === '0' || v === 'false' || v === 'off' || v === 'no');
};

export interface ErasureRequest {
  subjectRef: string;
  dataCategory: string;
  /** Klasa retencji danych (klucz STATUTORY_RETENTION_MINIMUMS, np. 'payroll'); inna = brak obowiazku ustawowego. */
  retentionClass: string;
  /** ISO: od kiedy liczy sie retencja (data zdarzenia/dokumentu). */
  retentionStartIso: string;
  decidedBy: string;
  /** Uzasadnienie dla osoby (bez danych osobowych). */
  reason: string;
  /** true gdy pozostale dane tej osoby mozna usunac, a tylko ta kategoria zostaje. */
  partial?: boolean;
}

export type ErasureOutcome = { allowed: true } | { allowed: false; refusal: ErasureRefusal };

/**
 * Wniosek o usuniecie (art. 17 RODO) a retencja ustawowa. Blokada kasowania: gdy klasa retencji ma minimum ustawowe
 * i termin jeszcze nie minal, usuniecie jest zabronione, a odmowa trafia do niezmiennego rejestru.
 * Wywolujacy kasowanie MUSI najpierw wywolac evaluate() i kasowac tylko przy allowed=true.
 */
export class ErasureService {
  constructor(
    private readonly store: ErasureRefusalStore,
    private readonly clock: Clock,
  ) {}

  async evaluate(req: ErasureRequest): Promise<ErasureOutcome> {
    const start = Date.parse(req.retentionStartIso);
    if (!Number.isFinite(start)) throw new Error('erasure: niepoprawny retentionStartIso');
    if (req.reason.trim().length === 0 || req.subjectRef.trim().length === 0) throw new Error('erasure: pusty subjectRef lub reason');
    const rule = STATUTORY_RETENTION_MINIMUMS[req.retentionClass];
    if (!rule) return { allowed: true };
    const untilMs = start + rule.days * DAY_MS;
    if (untilMs <= this.clock.nowMs()) return { allowed: true };
    const refusal = await this.store.insert({
      id: randomUUID(),
      subjectRef: req.subjectRef,
      dataCategory: req.dataCategory,
      retentionClass: req.retentionClass,
      legalBasis: rule.basis,
      retainedUntil: new Date(untilMs).toISOString(),
      decision: req.partial === true ? 'partial' : 'refused',
      reason: req.reason.trim().slice(0, 500),
      decidedBy: req.decidedBy,
      createdAt: this.clock.now().toISOString(),
    });
    return { allowed: false, refusal };
  }

  /** Rzuca, gdy kasowanie jest zablokowane (do uzycia tuz przed DELETE/anonimizacja). */
  async assertErasable(req: ErasureRequest): Promise<void> {
    const out = await this.evaluate(req);
    if (!out.allowed) throw new Error(`erasure_blocked: ${out.refusal.legalBasis}, do ${out.refusal.retainedUntil}`);
  }

  history(subjectRef: string): Promise<ErasureRefusal[]> {
    return this.store.listBySubject(subjectRef);
  }

  active(): Promise<ErasureRefusal[]> {
    return this.store.listActive(this.clock.now().toISOString());
  }
}
