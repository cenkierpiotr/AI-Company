import type { Delivery, Notification } from '../notify/policy.js';
import type { AlertSink } from './service.js';

// Alert wstrzymanego watku jako powiadomienie (kanal alarmowy, dostarczane od razu), nie tylko wpis w logu.
// Powiadomienie niesie wylacznie referencje (bez tresci); blad dostarczenia nie moze zablokowac wstrzymania watku.

export interface NotifyAlertDeps {
  notifier: { notify(personId: string, n: Notification): Promise<Delivery> };
  /** Osoby do powiadomienia (np. aktywni admini). */
  recipients(): Promise<string[]>;
  log(message: string): void;
}

export class NotifyAlertSink implements AlertSink {
  constructor(private readonly deps: NotifyAlertDeps) {}

  async notify(a: { code: string; threadId: string; correlationId: string; incidentId: string }): Promise<void> {
    this.deps.log(`internal-comm: wstrzymano watek ${a.threadId} (${a.code}), incydent ${a.incidentId}`);
    let to: string[] = [];
    try {
      to = await this.deps.recipients();
    } catch (e) {
      this.deps.log(`internal-comm: nie udalo sie ustalic odbiorcow alertu: ${e instanceof Error ? e.message : String(e)}`);
    }
    if (to.length === 0) {
      this.deps.log(`internal-comm: alert watku ${a.threadId} bez powiadomienia (brak odbiorcow)`);
      return;
    }
    const n: Notification = { kind: 'incident', channel: 'alarm', ref: `internal-comm:thread:${a.threadId}:incident:${a.incidentId}` };
    for (const p of to) {
      try {
        await this.deps.notifier.notify(p, n);
      } catch (e) {
        this.deps.log(`internal-comm: powiadomienie ${p} nie powiodlo sie: ${e instanceof Error ? e.message : String(e)}`);
      }
    }
  }
}
