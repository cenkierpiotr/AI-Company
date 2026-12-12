import { createHash } from 'node:crypto';

// Porty zakupow. Oba sa akcjami na zewnatrz: serwis wola je WYLACZNIE po decyzji czlowieka.

/** Weryfikacja dostawcy (adapter produkcyjny: biala lista/VIES/GUS z modulu P2P przez odcisk NIP). */
export interface SupplierVerificationPort {
  isVerified(supplierRef: string): Promise<boolean>;
}

export interface DispatchReceipt {
  dispatchRef: string;
  /** true, gdy ten sam klucz idempotencji zwrocil istniejace zlecenie. */
  reused: boolean;
}

export interface SupplierDispatchPort {
  sendRfq(req: { rfqId: string; supplierRef: string; idempotencyKey: string }): Promise<DispatchReceipt>;
  placeOrder(req: { poRef: string; supplierRef: string; idempotencyKey: string }): Promise<DispatchReceipt>;
}

export const dispatchKey = (kind: 'rfq' | 'order', id: string, supplierRef: string): string => createHash('sha256').update(`${kind}|${id}|${supplierRef}`).digest('hex');

export class FakeSupplierVerification implements SupplierVerificationPort {
  constructor(private readonly verified: Set<string> = new Set()) {}
  allow(...refs: string[]): void {
    for (const r of refs) this.verified.add(r);
  }
  async isVerified(supplierRef: string): Promise<boolean> {
    return this.verified.has(supplierRef);
  }
}

export class FakeSupplierDispatch implements SupplierDispatchPort {
  readonly rfqs = new Map<string, string>();
  readonly orders = new Map<string, string>();
  failNext = false;
  private n = 0;
  private put(map: Map<string, string>, key: string): DispatchReceipt {
    if (this.failNext) {
      this.failNext = false;
      throw new Error('dostawca niedostepny');
    }
    const ex = map.get(key);
    if (ex) return { dispatchRef: ex, reused: true };
    this.n += 1;
    const ref = `DSP-${String(this.n).padStart(4, '0')}`;
    map.set(key, ref);
    return { dispatchRef: ref, reused: false };
  }
  async sendRfq(req: { rfqId: string; supplierRef: string; idempotencyKey: string }): Promise<DispatchReceipt> {
    return this.put(this.rfqs, req.idempotencyKey);
  }
  async placeOrder(req: { poRef: string; supplierRef: string; idempotencyKey: string }): Promise<DispatchReceipt> {
    return this.put(this.orders, req.idempotencyKey);
  }
}
