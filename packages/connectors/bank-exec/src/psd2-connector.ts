import { ConnectorApiError, assertMode, type Connector, type ModeGates } from '@acos/connector-sdk';
import { createError } from '@acos/contracts';
import { isNightWarsaw } from './night.js';
import {
  requestIdFromKey,
  type PaymentInitiationPort,
  type PaymentInitiationRequest,
  type PaymentInitiationResult,
  type PaymentStatusResult,
  type PisProtocol,
} from './psd2-types.js';

const DECISION_REF = /^[A-Za-z0-9][A-Za-z0-9._:-]{2,127}$/;

/**
 * Konektor `out`/`execute` inicjujacy platnosci PSD2 PIS. Bramki: assertMode (executeAllowed), decisionRef,
 * akceptacja czlowieka (strefa critical), cisza nocna, idempotencja (ten sam klucz = jedna inicjacja).
 * Status "zbudowany wg dokumentacji, niezweryfikowany na zywo".
 */
export class Psd2PaymentConnector implements Connector, PaymentInitiationPort {
  readonly name = 'bank-exec-psd2';
  readonly direction = 'out' as const;
  readonly mode = 'execute' as const;
  /** idempotencyKey -> wynik pierwszej inicjacji. */
  private readonly byKey = new Map<string, PaymentInitiationResult>();
  /** providerRef -> zadanie (potrzebne do etapu complete w PolishAPI). */
  private readonly pending = new Map<string, PaymentInitiationRequest>();
  /** Zadania w toku (ochrona przed rownoleglym dubletem). */
  private readonly inflight = new Map<string, Promise<PaymentInitiationResult>>();

  constructor(
    private readonly protocol: PisProtocol,
    gates: ModeGates,
    // eslint-disable-next-line no-restricted-syntax -- domyslny zegar systemowy; testy wstrzykuja wlasny
    private readonly clock: { now(): Date } = { now: () => new Date() },
    private readonly correlationId: () => string = () => 'bank-exec-psd2',
  ) {
    assertMode(this.direction, this.mode, gates);
  }

  private reject(code: 'VALIDATION_FAILED' | 'FORBIDDEN' | 'UNAVAILABLE', message: string): never {
    throw new ConnectorApiError(createError({ code, message, correlation_id: this.correlationId() }));
  }

  private validate(req: PaymentInitiationRequest): void {
    if (!DECISION_REF.test(req.decisionRef)) this.reject('FORBIDDEN', 'bank-exec: brak poprawnego decisionRef');
    if (req.approval?.zone !== 'critical' || !req.approval.approvedBy) this.reject('FORBIDDEN', 'bank-exec: wymagana akceptacja czlowieka (strefa critical)');
    if (req.idempotencyKey.length < 8) this.reject('VALIDATION_FAILED', 'bank-exec: klucz idempotencji zbyt krotki');
    if (req.endToEndId.length === 0 || req.endToEndId.length > 35) this.reject('VALIDATION_FAILED', 'bank-exec: endToEndId 1-35 znakow');
    if (req.amountMinor <= 0n) this.reject('VALIDATION_FAILED', 'bank-exec: kwota musi byc dodatnia');
  }

  async initiate(req: PaymentInitiationRequest): Promise<PaymentInitiationResult> {
    this.validate(req);
    const prior = this.byKey.get(req.idempotencyKey);
    if (prior !== undefined) return { ...prior, reused: true };
    const running = this.inflight.get(req.idempotencyKey);
    if (running !== undefined) return { ...(await running), reused: true };
    if (isNightWarsaw(this.clock.now())) this.reject('UNAVAILABLE', 'bank-exec: cisza nocna 19:00-06:55');
    const job = (async (): Promise<PaymentInitiationResult> => {
      const r = await this.protocol.submit(req, requestIdFromKey(req.idempotencyKey));
      const result: PaymentInitiationResult = { ...r, reused: false };
      this.byKey.set(req.idempotencyKey, result);
      this.pending.set(r.providerRef, req);
      return result;
    })();
    this.inflight.set(req.idempotencyKey, job);
    try {
      return await job;
    } finally {
      this.inflight.delete(req.idempotencyKey);
    }
  }

  async complete(providerRef: string, authorizationCode: string): Promise<PaymentInitiationResult> {
    const req = this.pending.get(providerRef);
    if (req === undefined) this.reject('VALIDATION_FAILED', 'bank-exec: nieznana inicjacja platnosci');
    if (isNightWarsaw(this.clock.now())) this.reject('UNAVAILABLE', 'bank-exec: cisza nocna 19:00-06:55');
    const r = await this.protocol.complete(providerRef, authorizationCode, req, requestIdFromKey(`complete|${req.idempotencyKey}`));
    const result: PaymentInitiationResult = { providerRef: r.providerRef, status: r.status, reused: false };
    // PolishAPI zmienia providerRef (paymentId); zachowaj mape i wynik pod kluczem idempotencji.
    this.pending.set(r.providerRef, req);
    this.byKey.set(req.idempotencyKey, result);
    return result;
  }

  async status(providerRef: string): Promise<PaymentStatusResult> {
    return this.protocol.status(providerRef);
  }
}
