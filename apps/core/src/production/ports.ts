import { createHash } from 'node:crypto';

/** Port uruchomienia produkcji (MES/ERP). Akcja na zewnatrz: serwis wola go WYLACZNIE po decyzji czlowieka, idempotentnie. */
export interface ProductionExecutionPort {
  startOrder(req: { orderRef: string; idempotencyKey: string }): Promise<{ dispatchRef: string; reused: boolean }>;
}

export const startKey = (orderId: string, orderRef: string): string => createHash('sha256').update(`prod-start|${orderId}|${orderRef}`).digest('hex');

export class FakeProductionExecution implements ProductionExecutionPort {
  readonly started = new Map<string, string>();
  failNext = false;
  private n = 0;
  async startOrder(req: { orderRef: string; idempotencyKey: string }): Promise<{ dispatchRef: string; reused: boolean }> {
    if (this.failNext) {
      this.failNext = false;
      throw new Error('system produkcyjny niedostepny');
    }
    const ex = this.started.get(req.idempotencyKey);
    if (ex) return { dispatchRef: ex, reused: true };
    this.n += 1;
    const ref = `MES-${String(this.n).padStart(4, '0')}`;
    this.started.set(req.idempotencyKey, ref);
    return { dispatchRef: ref, reused: false };
  }
}
