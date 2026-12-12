import type { AuditSink, Clock } from '@acos/contracts';
import type { KillSwitchService } from '../safety/kill-switch.js';
import type { Queryable } from '../safety/counter-store.js';
import { ComplianceGate, PgCompliance } from './compliance.js';
import { ChannelDispatcher, type DispatchActor, type ExecutePermission } from './dispatcher.js';
import { PiiVaultDraftStore, type DraftVault } from './pg-drafts.js';
import type { ChannelRegistry } from './registry.js';
import { PgChannelModes, PgDispatchStore, type ChannelMode, type ChannelModeReader } from './store.js';

// Role uprawnione do zatwierdzania wysylki (execute). Agenci nigdy: tworza wylacznie drafty.
const EXECUTE_ROLES: ReadonlySet<string> = new Set(['approver', 'admin']);

// Uprawnienie channel.execute: aktywne konto czlowieka z rola approver/admin (user_accounts.person_id lub id).
export function pgExecutePermission(db: Queryable): ExecutePermission {
  return async (actor: DispatchActor): Promise<boolean> => {
    if (actor.kind !== 'human') return false;
    const res = await db.query(
      `SELECT role FROM user_accounts WHERE (id = $1 OR person_id = $1) AND is_active`,
      [actor.id],
    );
    const role = res.rows[0]?.['role'];
    return typeof role === 'string' && EXECUTE_ROLES.has(role);
  };
}

// Poza trybem live kanaly zawsze w drafcie, niezaleznie od connector_settings (pas i szelki).
export class ModeCap implements ChannelModeReader {
  constructor(
    private readonly inner: ChannelModeReader,
    private readonly live: boolean,
  ) {}
  async modeOf(channel: string): Promise<ChannelMode> {
    return this.live ? this.inner.modeOf(channel) : 'draft';
  }
}

export interface ProductionDispatcherDeps {
  db: Queryable;
  vault: DraftVault;
  registry: ChannelRegistry;
  killSwitch: KillSwitchService;
  audit: AuditSink;
  clock: Pick<Clock, 'now'>;
  // true tylko przy ACOS_TELEPHONY_MODE=live.
  live: boolean;
}

// Produkcyjny ChannelDispatcher: zgody, godziny kontaktu, limity, rejestr wypisan i BEC z PgCompliance,
// zatwierdzenie + RBAC, tryb kanalu z connector_settings, kill-switch, tresc draftow w pii_vault.
export function createProductionChannelDispatcher(d: ProductionDispatcherDeps): ChannelDispatcher {
  const comp = new PgCompliance(d.db);
  return new ChannelDispatcher({
    registry: d.registry,
    store: new PgDispatchStore(d.db),
    drafts: new PiiVaultDraftStore(d.vault),
    modes: new ModeCap(new PgChannelModes(d.db), d.live),
    killSwitch: d.killSwitch,
    audit: d.audit,
    canExecute: pgExecutePermission(d.db),
    compliance: new ComplianceGate({ policies: comp, optouts: comp, consents: comp, bec: comp, rates: comp, clock: d.clock }),
  });
}
