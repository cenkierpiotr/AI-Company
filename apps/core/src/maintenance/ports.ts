import { createHash } from 'node:crypto';

/** Port planowania przestoju (CMMS). Akcja na zewnatrz: serwis wola go WYLACZNIE po decyzji czlowieka, idempotentnie. */
export interface MaintenanceSchedulingPort {
  scheduleDowntime(req: { orderRef: string; idempotencyKey: string }): Promise<{ dispatchRef: string; reused: boolean }>;
}

export const downtimeKey = (orderId: string, orderRef: string): string => createHash('sha256').update(`maint-downtime|${orderId}|${orderRef}`).digest('hex');

export class FakeMaintenanceScheduling implements MaintenanceSchedulingPort {
  readonly scheduled = new Map<string, string>();
  failNext = false;
  private n = 0;
  async scheduleDowntime(req: { orderRef: string; idempotencyKey: string }): Promise<{ dispatchRef: string; reused: boolean }> {
    if (this.failNext) {
      this.failNext = false;
      throw new Error('system utrzymania ruchu niedostepny');
    }
    const ex = this.scheduled.get(req.idempotencyKey);
    if (ex) return { dispatchRef: ex, reused: true };
    this.n += 1;
    const ref = `CMMS-${String(this.n).padStart(4, '0')}`;
    this.scheduled.set(req.idempotencyKey, ref);
    return { dispatchRef: ref, reused: false };
  }
}
