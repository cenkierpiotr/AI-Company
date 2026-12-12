import type { AuditSink } from '@acos/contracts';
import type { KillSwitchService } from '../safety/kill-switch.js';
import type { Queryable } from '../safety/counter-store.js';
import type { ChannelMessage } from './adapter.js';
import type { ComplianceGate } from './compliance.js';
import type { ChannelRegistry } from './registry.js';
import type { ChannelModeReader, DispatchRecord, DispatchStore, DraftContentStore } from './store.js';

export interface DispatchActor {
  kind: 'human' | 'agent' | 'system';
  id: string;
}

export interface DispatchRequest {
  channel: string;
  agentId: string;
  actor: DispatchActor;
  message: ChannelMessage;
  // Jawna flaga: bez niej zawsze powstaje wylacznie draft.
  execute?: boolean;
  // Zatwierdzenie czlowieka (approval_id); wymagane do execute.
  approvalId?: string;
  // Zatwierdzenie systemowe z polityki akceptacji (tryb auto / auto_notify, ADR-0025). Nie omija trybu execute,
  // uprawnienia, bramek zgodnosci ani kill-switcha; zastepuje wylacznie zatwierdzenie czlowieka.
  policyApproval?: PolicyApproval;
}

export interface PolicyApproval {
  intentId: string;
  mode: 'auto' | 'auto_notify';
}

export interface ExecuteRequest {
  dispatchId: string;
  actor: DispatchActor;
  approvalId?: string;
  policyApproval?: PolicyApproval;
}

// Uprawnienie "channel.execute" per aktor i kanal (RBAC/policy podpina wywolujacy).
export type ExecutePermission = (actor: DispatchActor, channel: string) => Promise<boolean>;

export type DispatchOutcome =
  | { status: 'draft'; dispatch: DispatchRecord }
  | { status: 'sent'; dispatch: DispatchRecord }
  | { status: 'blocked'; dispatch: DispatchRecord; reasonCode: string }
  | { status: 'failed'; dispatch: DispatchRecord; reasonCode: string };

export interface DispatcherDeps {
  registry: ChannelRegistry;
  store: DispatchStore;
  drafts: DraftContentStore;
  modes: ChannelModeReader;
  killSwitch: KillSwitchService;
  audit: AuditSink;
  canExecute: ExecutePermission;
  // OIC-T09: bramki zgodnosci przed kazda wysylka (wymagane, brak obejscia).
  compliance: ComplianceGate;
}

export class UnknownChannelError extends Error {
  constructor(code: string) {
    super(`Nieznany kanal: ${code}`);
    this.name = 'UnknownChannelError';
  }
}

// Pojedynczy punkt wysylki ze wszystkich kanalow. Domyslnie draft; execute dopiero po
// jawnej fladze, uprawnieniu, zatwierdzeniu, trybie execute w connector_settings i braku kill-switcha.
export class ChannelDispatcher {
  constructor(private readonly d: DispatcherDeps) {}

  async submit(req: DispatchRequest): Promise<DispatchOutcome> {
    const adapter = this.d.registry.get(req.channel);
    if (!adapter) throw new UnknownChannelError(req.channel);
    const valid = adapter.validate(req.message);
    if (!valid.ok) {
      const draftRef = await this.d.drafts.put({ channel: req.channel, recipientRef: req.message.recipientRef, payload: null });
      const rec = await this.d.store.create(this.blank(req, draftRef, 'blocked', valid.reasonCode));
      await this.audit(req.actor, rec, 'blocked', valid.reasonCode);
      return { status: 'blocked', dispatch: rec, reasonCode: valid.reasonCode };
    }
    const base = await adapter.prepare(req.message);
    // Metadane bramek zgodnosci wedruja z draftem, zeby execute() po zatwierdzeniu widzialo te same dane.
    const prepared = req.message.meta ? { ...base, meta: req.message.meta } : base;
    const draftRef = await this.d.drafts.put(prepared);
    const rec = await this.d.store.create({
      ...this.blank(req, draftRef, 'draft', null),
      executeRequested: req.execute === true,
    });
    if (req.execute !== true) {
      await this.audit(req.actor, rec, 'draft', 'execute_flag_missing');
      return { status: 'draft', dispatch: rec };
    }
    return this.run(rec, req.actor, req.approvalId, req.policyApproval);
  }

  // Wysylka istniejacego draftu po zatwierdzeniu (idempotentna: sent nie wysyla ponownie).
  async execute(req: ExecuteRequest): Promise<DispatchOutcome> {
    const rec = await this.d.store.get(req.dispatchId);
    if (!rec) throw new Error(`Brak wysylki ${req.dispatchId}`);
    if (rec.status === 'sent') return { status: 'sent', dispatch: rec };
    if (rec.status !== 'draft') {
      return { status: 'blocked', dispatch: rec, reasonCode: `status_${rec.status}` };
    }
    const marked = await this.d.store.update(rec.id, { executeRequested: true });
    return this.run(marked, req.actor, req.approvalId, req.policyApproval);
  }

  async status(dispatchId: string): Promise<DispatchRecord | null> {
    return this.d.store.get(dispatchId);
  }

  async cancel(dispatchId: string, actor: DispatchActor): Promise<boolean> {
    const rec = await this.d.store.get(dispatchId);
    if (!rec) return false;
    if (rec.status === 'draft') {
      const upd = await this.d.store.update(rec.id, { status: 'cancelled', reasonCode: 'cancelled_draft' });
      await this.audit(actor, upd, 'cancelled', 'cancelled_draft');
      return true;
    }
    if (rec.status === 'sent' && rec.externalRef) {
      const adapter = this.d.registry.get(rec.channel);
      if (adapter && (await adapter.cancel(rec.externalRef))) {
        const upd = await this.d.store.update(rec.id, { status: 'cancelled', reasonCode: 'cancelled_sent' });
        await this.audit(actor, upd, 'cancelled', 'cancelled_sent');
        return true;
      }
    }
    return false;
  }

  private blank(
    req: DispatchRequest,
    draftRef: string,
    status: DispatchRecord['status'],
    reasonCode: string | null,
  ): Omit<DispatchRecord, 'id'> {
    return {
      channel: req.channel,
      agentId: req.agentId,
      status,
      executeRequested: false,
      reasonCode,
      externalRef: null,
      draftRef,
      approvalId: null,
    };
  }

  private async run(rec: DispatchRecord, actor: DispatchActor, approvalId?: string, policyApproval?: PolicyApproval): Promise<DispatchOutcome> {
    const block = async (reasonCode: string): Promise<DispatchOutcome> => {
      const upd = await this.d.store.update(rec.id, { status: 'blocked', reasonCode });
      await this.audit(actor, upd, 'blocked', reasonCode);
      return { status: 'blocked', dispatch: upd, reasonCode };
    };

    // Odroczenie: status zostaje draft (ponowna proba przez execute), kod powodu trafia do rekordu i audytu.
    const defer = async (reasonCode: string): Promise<DispatchOutcome> => {
      const upd = await this.d.store.update(rec.id, { reasonCode });
      await this.audit(actor, upd, 'blocked', reasonCode);
      return { status: 'blocked', dispatch: upd, reasonCode };
    };

    if (!approvalId && !policyApproval) return block('approval_missing');
    if (!(await this.d.canExecute(actor, rec.channel))) return block('permission_denied');
    if ((await this.d.modes.modeOf(rec.channel)) !== 'execute') return block('channel_mode_draft');
    const adapter = this.d.registry.get(rec.channel);
    if (!adapter) return block('channel_unregistered');
    const prepared = await this.d.drafts.get(rec.draftRef);
    if (!prepared) return block('draft_missing');

    // Bramki zgodnosci: kody trwale blokuja, odroczone (godziny kontaktu) zostawiaja draft do ponowienia.
    const ctx = { channel: rec.channel, kind: adapter.kind, prepared };
    const gate = await this.d.compliance.check(ctx);
    if (!gate.ok) return gate.retryable ? defer(gate.reasonCode) : block(gate.reasonCode);

    // Kill-switch sprawdzany jako ostatni, tuz przed wysylka (pierwszenstwo nad wszystkim).
    const halted = await this.d.killSwitch.isHalted({ agentId: rec.agentId, connectorId: rec.channel });
    if (halted) return block(`kill_switch_${halted.scope}`);

    // Limit zajmowany dopiero po kill-switchu; nadmiar zostaje w drafcie (kolejka bez strat).
    const slot = await this.d.compliance.reserve(ctx);
    if (!slot.ok) return defer(slot.reasonCode);

    if (approvalId) await this.d.store.update(rec.id, { approvalId });
    let outcome;
    try {
      outcome = await adapter.send(prepared);
    } catch {
      outcome = { ok: false as const, reasonCode: 'adapter_error' };
    }
    if (!outcome.ok) {
      // Nieudana wysylka nie zuzywa limitu.
      await this.d.compliance.release(slot.token);
      const upd = await this.d.store.update(rec.id, { status: 'failed', reasonCode: outcome.reasonCode });
      await this.audit(actor, upd, 'failed', outcome.reasonCode);
      return { status: 'failed', dispatch: upd, reasonCode: outcome.reasonCode };
    }
    const upd = await this.d.store.update(rec.id, { status: 'sent', externalRef: outcome.externalRef, reasonCode: null });
    await this.audit(actor, upd, 'sent', approvalId ? 'approved_execute' : `policy_${policyApproval?.mode ?? 'auto'}`);
    return { status: 'sent', dispatch: upd };
  }

  // Meta tylko z kodow i identyfikatorow (allowlista audytu); tresci nie ma w audycie.
  private async audit(actor: DispatchActor, rec: DispatchRecord, decision: string, reasonCode: string): Promise<void> {
    await this.d.audit.append({
      actor,
      action: `channel.dispatch.${decision}`,
      meta: {
        target_id: rec.channel,
        agent_id: rec.agentId,
        task_id: rec.id,
        decision,
        reason_code: reasonCode,
        ...(rec.approvalId ? { approval_id: rec.approvalId } : {}),
      },
    });
  }
}

// Zapewnia wiersz w channels dla kazdego zarejestrowanego adaptera (FK z channel_dispatches).
export async function syncChannelRows(db: Queryable, registry: ChannelRegistry): Promise<void> {
  for (const c of registry.list()) {
    await db.query(`INSERT INTO channels (code, kind) VALUES ($1, $2) ON CONFLICT (code) DO NOTHING`, [c.code, c.kind]);
  }
}
