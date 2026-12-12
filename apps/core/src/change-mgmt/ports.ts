// Porty modulu CHANGE-MGMT. Adapter docelowy (email/intranet/chat) dostarcza integrator; tu kontrakt i fake.
import type { CommChannel } from './types.js';

export interface ChangeNotice {
  itemId: string;
  initiativeId: string;
  groupName: string;
  channel: CommChannel;
  message: string;
  dueOn: string;
}

/** Jedyna droga wysylki komunikatu zmiany. Idempotentna po itemId: ten sam wpis nie jest wysylany drugi raz. */
export interface ChangeNoticePort {
  send(n: ChangeNotice): Promise<{ delivered: boolean; duplicate: boolean }>;
}

export class FakeChangeNoticeSink implements ChangeNoticePort {
  readonly sent = new Map<string, ChangeNotice>();
  async send(n: ChangeNotice): Promise<{ delivered: boolean; duplicate: boolean }> {
    if (this.sent.has(n.itemId)) return { delivered: true, duplicate: true };
    this.sent.set(n.itemId, n);
    return { delivered: true, duplicate: false };
  }
}
