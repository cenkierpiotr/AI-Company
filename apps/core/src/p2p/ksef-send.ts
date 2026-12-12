// M6-T03: handler `cmd.ksef.send`. JEDYNA sciezka wysylki do KSeF (test statyczny egzekwuje, ze nikt inny
// nie wola `submitInvoice`). Bramki: kill-switch -> tryb execute (wlaczany recznie) -> zatwierdzenie czlowieka.
import { cmdSubject, createError, type ActionableError, type AuditSink } from '@acos/contracts';
import { killSwitchGate, type KillSwitchService } from '../safety/kill-switch.js';
import { refHash } from '../audit/meta.js';

export const KSEF_SEND_COMMAND = cmdSubject('ksef', 'send');
export const KSEF_CONNECTOR_ID = 'ksef-write';

/** Port zapisu zdefiniowany strukturalnie w core (konektor ksef-write go implementuje). */
export interface KsefWriteGateway {
  submitInvoice(req: { invoiceRef: string; xml: string; approvedBy: string | null; corrects?: string }): Promise<{
    id: string;
    ksefNumber: string;
    upoBlobKey: string;
    upoSha256: string;
    reused: boolean;
  }>;
}

export type KsefSendResult =
  | { ok: true; submissionId: string; ksefNumber: string; upoSha256: string; reused: boolean }
  | { ok: false; code: 'KILL_SWITCH' | 'EXECUTE_NOT_ENABLED' | 'NOT_APPROVED' | 'FAILED'; error?: ActionableError };

export interface KsefSendDeps {
  gateway: KsefWriteGateway;
  killSwitch: KillSwitchService;
  audit: AuditSink;
  executeEnabled: () => Promise<boolean>;
  /** Czy dana osoba zatwierdzila wysylke tej faktury (z tabeli zatwierdzen). */
  approvedBy: (invoiceRef: string) => Promise<string | null>;
}

export class KsefSendHandler {
  readonly command = KSEF_SEND_COMMAND;
  constructor(private readonly d: KsefSendDeps) {}

  private async deny(code: Exclude<KsefSendResult, { ok: true }>['code'], ref: string, error?: ActionableError): Promise<KsefSendResult> {
    await this.d.audit.append({ actor: { kind: 'system', id: 'ksef-send' }, action: 'ksef.send.denied', meta: { ref_hash: refHash(ref), result: code } });
    return error === undefined ? { ok: false, code } : { ok: false, code, error };
  }

  async handle(cmd: { invoiceRef: string; xml: string; corrects?: string; correlationId: string }): Promise<KsefSendResult> {
    const gate = await killSwitchGate(this.d.killSwitch, { connectorId: KSEF_CONNECTOR_ID }, cmd.correlationId);
    if (!gate.ok) return this.deny('KILL_SWITCH', cmd.invoiceRef, gate.error);
    if (!(await this.d.executeEnabled())) return this.deny('EXECUTE_NOT_ENABLED', cmd.invoiceRef);
    const approvedBy = await this.d.approvedBy(cmd.invoiceRef);
    if (approvedBy === null) return this.deny('NOT_APPROVED', cmd.invoiceRef);
    try {
      const req = cmd.corrects === undefined ? { invoiceRef: cmd.invoiceRef, xml: cmd.xml, approvedBy } : { invoiceRef: cmd.invoiceRef, xml: cmd.xml, approvedBy, corrects: cmd.corrects };
      const r = await this.d.gateway.submitInvoice(req);
      await this.d.audit.append({ actor: { kind: 'system', id: 'ksef-send' }, action: 'ksef.send.done', meta: { ref_hash: refHash(cmd.invoiceRef), result: r.reused ? 'reused' : 'sent' } });
      return { ok: true, submissionId: r.id, ksefNumber: r.ksefNumber, upoSha256: r.upoSha256, reused: r.reused };
    } catch (e) {
      const code = (e as { code?: string }).code ?? 'FAILED';
      return this.deny('FAILED', cmd.invoiceRef, createError({ code: 'INTERNAL', message: `Wysylka KSeF nieudana: ${code}`, correlation_id: cmd.correlationId }));
    }
  }
}
