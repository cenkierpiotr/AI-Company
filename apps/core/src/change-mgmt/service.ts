import { randomUUID } from 'node:crypto';
import type { AuditSink, Clock } from '@acos/contracts';
import type { InboxSink } from '../policy/engine.js';
import { isDate, type Actor } from '../table-kit/table.js';
import type { ChangeNoticePort } from './ports.js';
import type { ChangeMgmtStore } from './store.js';
import {
  CHANGE_APPROVAL_INTENT,
  CHANGE_IMPACT_ASSESSOR_ID,
  COMM_CHANNELS,
  IMPACT_LEVELS,
  adoptionTrend,
  summarizeImpact,
  type AdoptionPoint,
  type AdoptionTrendGroup,
  type CommChannel,
  type CommItem,
  type GroupImpact,
  type ImpactLevel,
  type ImpactSummary,
  type Initiative,
} from './types.js';

export type ChangeMgmtErrorCode = 'NOT_FOUND' | 'INVALID' | 'FORBIDDEN' | 'CONFLICT';
export class ChangeMgmtError extends Error {
  constructor(
    readonly code: ChangeMgmtErrorCode,
    message: string,
  ) {
    super(message);
    this.name = 'ChangeMgmtError';
  }
}
export type ChangeMgmtActor = Actor;

export interface ChangeMgmtServiceDeps {
  clock: Clock;
  store: ChangeMgmtStore;
  notices: ChangeNoticePort;
  inbox: InboxSink;
  audit: AuditSink;
  newId?: () => string;
}

export interface GroupInput {
  groupName: string;
  headcount: number;
  impactLevel: ImpactLevel;
  readiness: number;
}

const text = (v: string, max: number, what: string): string => {
  const t = (typeof v === 'string' ? v : '').trim();
  if (t.length < 1 || t.length > max) throw new ChangeMgmtError('INVALID', `${what}: 1-${String(max)} znakow.`);
  return t;
};
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

/** Inicjatywy zmiany organizacyjnej: ocena wplywu (agent), decyzje i wysylka komunikacji (po zatwierdzeniu czlowieka). */
export class ChangeMgmtService {
  private readonly id: () => string;
  constructor(private readonly d: ChangeMgmtServiceDeps) {
    this.id = d.newId ?? randomUUID;
  }

  private nowIso(): string {
    return this.d.clock.now().toISOString();
  }
  private async audit(actor: ChangeMgmtActor, action: string, meta: Record<string, unknown>): Promise<void> {
    await this.d.audit.append({ actor, action, meta });
  }
  private requireHuman(actor: ChangeMgmtActor, what: string): void {
    if (actor.kind !== 'human') throw new ChangeMgmtError('FORBIDDEN', `${what}: wymagana decyzja czlowieka.`);
  }
  private async mustInitiative(id: string): Promise<Initiative> {
    const i = id ? await this.d.store.initiatives.get(id) : undefined;
    if (!i) throw new ChangeMgmtError('NOT_FOUND', 'Nie znaleziono inicjatywy.');
    return i;
  }

  // ---------- Inicjatywy ----------

  async proposeInitiative(input: { title: string; description: string; sponsorRef: string; goLiveOn: string }, actor: ChangeMgmtActor): Promise<{ initiative: Initiative; created: boolean }> {
    const title = text(input.title, 200, 'Tytul inicjatywy');
    const description = text(input.description, 2000, 'Opis inicjatywy');
    if (!UUID.test(input.sponsorRef ?? '')) throw new ChangeMgmtError('INVALID', 'Sponsor: wymagany odnosnik (uuid).');
    if (!isDate(input.goLiveOn ?? '')) throw new ChangeMgmtError('INVALID', 'Data go-live: format YYYY-MM-DD.');
    const now = this.nowIso();
    const res = await this.d.store.initiatives.insert({
      id: this.id(),
      title,
      description,
      sponsorRef: input.sponsorRef,
      goLiveOn: input.goLiveOn,
      status: 'proposed',
      assessedBy: null,
      approvedBy: null,
      createdAt: now,
      updatedAt: now,
      approvedAt: null,
    });
    if (res.created) await this.audit(actor, 'change_mgmt.initiative.proposed', { initiative_id: res.row.id });
    return { initiative: res.row, created: res.created };
  }

  /**
   * Ocena wplywu na grupy (agent lub czlowiek). Idempotentna po (inicjatywa, grupa).
   * Pierwsza ocena zmienia status na assessed i kieruje inicjatywe do decyzji czlowieka przez inbox.
   */
  async assessImpact(initiativeId: string, groups: GroupInput[], actor: ChangeMgmtActor): Promise<{ initiative: Initiative; summary: ImpactSummary; created: number }> {
    const ini = await this.mustInitiative(initiativeId);
    if (ini.status !== 'proposed' && ini.status !== 'assessed') throw new ChangeMgmtError('CONFLICT', 'Inicjatywa zatwierdzona lub zamknieta: ocena zablokowana.');
    if (!Array.isArray(groups) || groups.length === 0 || groups.length > 100) throw new ChangeMgmtError('INVALID', 'Ocena: 1-100 grup.');
    const prepared = groups.map((g) => {
      if (!IMPACT_LEVELS.includes(g.impactLevel)) throw new ChangeMgmtError('INVALID', 'Nieznany poziom wplywu.');
      if (!Number.isInteger(g.headcount) || g.headcount < 0 || g.headcount > 1_000_000) throw new ChangeMgmtError('INVALID', 'Liczba osob: calkowita 0-1000000.');
      if (!Number.isInteger(g.readiness) || g.readiness < 1 || g.readiness > 5) throw new ChangeMgmtError('INVALID', 'Gotowosc: liczba calkowita 1-5.');
      return { ...g, groupName: text(g.groupName, 120, 'Nazwa grupy') };
    });
    let created = 0;
    const now = this.nowIso();
    for (const g of prepared) {
      const r = await this.d.store.groups.insert({ id: this.id(), initiativeId: ini.id, groupName: g.groupName, headcount: g.headcount, impactLevel: g.impactLevel, readiness: g.readiness, createdAt: now });
      if (r.created) created += 1;
    }
    let cur = ini;
    if (ini.status === 'proposed') {
      cur = (await this.d.store.initiatives.update(ini.id, { status: 'assessed', assessedBy: actor.id, updatedAt: now })) ?? ini;
      await this.d.inbox.enqueue({
        intentId: ini.id,
        agentId: actor.kind === 'agent' ? actor.id : CHANGE_IMPACT_ASSESSOR_ID,
        type: CHANGE_APPROVAL_INTENT,
        requiresContentPreview: true,
        payload: { initiativeId: ini.id, title: ini.title, goLiveOn: ini.goLiveOn },
      });
    }
    if (created > 0) await this.audit(actor, 'change_mgmt.impact.assessed', { initiative_id: ini.id, groups_added: created });
    return { initiative: cur, summary: await this.impactSummary(ini.id), created };
  }

  async impactSummary(initiativeId: string): Promise<ImpactSummary> {
    await this.mustInitiative(initiativeId);
    return summarizeImpact(await this.d.store.groups.list({ initiativeId }));
  }

  /** Zatwierdzenie inicjatywy: tylko czlowiek i tylko po ocenie wplywu; idempotentne. */
  async approveInitiative(initiativeId: string, actor: ChangeMgmtActor): Promise<Initiative> {
    this.requireHuman(actor, 'Zatwierdzenie inicjatywy');
    const ini = await this.mustInitiative(initiativeId);
    if (ini.status === 'approved') return ini;
    if (ini.status !== 'assessed') throw new ChangeMgmtError('CONFLICT', 'Zatwierdzic mozna tylko ocenione inicjatywy.');
    const now = this.nowIso();
    const next = await this.d.store.initiatives.update(ini.id, { status: 'approved', approvedBy: actor.id, approvedAt: now, updatedAt: now });
    await this.audit(actor, 'change_mgmt.initiative.approved', { initiative_id: ini.id });
    return next ?? ini;
  }

  async markRolledOut(initiativeId: string, actor: ChangeMgmtActor): Promise<Initiative> {
    this.requireHuman(actor, 'Rollout inicjatywy');
    const ini = await this.mustInitiative(initiativeId);
    if (ini.status === 'rolled_out') return ini;
    if (ini.status !== 'approved') throw new ChangeMgmtError('CONFLICT', 'Rollout wymaga zatwierdzonej inicjatywy.');
    const next = await this.d.store.initiatives.update(ini.id, { status: 'rolled_out', updatedAt: this.nowIso() });
    await this.audit(actor, 'change_mgmt.initiative.rolled_out', { initiative_id: ini.id });
    return next ?? ini;
  }

  async closeInitiative(initiativeId: string, actor: ChangeMgmtActor): Promise<Initiative> {
    this.requireHuman(actor, 'Zamkniecie inicjatywy');
    const ini = await this.mustInitiative(initiativeId);
    if (ini.status === 'closed') return ini;
    if (ini.status !== 'rolled_out') throw new ChangeMgmtError('CONFLICT', 'Zamknac mozna tylko wdrozona inicjatywe.');
    const next = await this.d.store.initiatives.update(ini.id, { status: 'closed', updatedAt: this.nowIso() });
    await this.audit(actor, 'change_mgmt.initiative.closed', { initiative_id: ini.id });
    return next ?? ini;
  }

  getInitiative(id: string): Promise<Initiative> {
    return this.mustInitiative(id);
  }
  listInitiatives(): Promise<Initiative[]> {
    return this.d.store.initiatives.list();
  }
  listGroups(initiativeId: string): Promise<GroupImpact[]> {
    return this.d.store.groups.list({ initiativeId });
  }

  // ---------- Komunikacja ----------

  /** Szkic pozycji planu komunikacji (agent lub czlowiek); nic nie jest wysylane. Idempotentny po (inicjatywa, grupa, kanal, termin). */
  async draftCommItem(initiativeId: string, input: { groupName: string; message: string; channel: CommChannel; dueOn: string }, actor: ChangeMgmtActor): Promise<{ item: CommItem; created: boolean }> {
    const ini = await this.mustInitiative(initiativeId);
    if (ini.status === 'closed') throw new ChangeMgmtError('CONFLICT', 'Inicjatywa zamknieta.');
    const groupName = text(input.groupName, 120, 'Nazwa grupy');
    const message = text(input.message, 2000, 'Komunikat');
    if (!COMM_CHANNELS.includes(input.channel)) throw new ChangeMgmtError('INVALID', 'Nieznany kanal.');
    if (!isDate(input.dueOn ?? '')) throw new ChangeMgmtError('INVALID', 'Termin: format YYYY-MM-DD.');
    if ((await this.d.store.groups.list({ initiativeId, groupName })).length === 0) throw new ChangeMgmtError('NOT_FOUND', 'Grupa nie wystepuje w ocenie wplywu.');
    const res = await this.d.store.comms.insert({
      id: this.id(),
      initiativeId,
      groupName,
      message,
      channel: input.channel,
      dueOn: input.dueOn,
      status: 'draft',
      approvedBy: null,
      approvedAt: null,
      sentAt: null,
      createdAt: this.nowIso(),
    });
    if (res.created) await this.audit(actor, 'change_mgmt.comm.drafted', { item_id: res.row.id, initiative_id: initiativeId });
    return { item: res.row, created: res.created };
  }

  private async mustItem(id: string): Promise<CommItem> {
    const c = id ? await this.d.store.comms.get(id) : undefined;
    if (!c) throw new ChangeMgmtError('NOT_FOUND', 'Nie znaleziono pozycji komunikacji.');
    return c;
  }

  /** Zatwierdzenie pozycji komunikacji: tylko czlowiek; idempotentne (zatwierdzona/wyslana zostaje). */
  async approveCommItem(itemId: string, actor: ChangeMgmtActor): Promise<CommItem> {
    this.requireHuman(actor, 'Zatwierdzenie komunikatu');
    const c = await this.mustItem(itemId);
    if (c.status !== 'draft') return c;
    const next = await this.d.store.comms.update(c.id, { status: 'approved', approvedBy: actor.id, approvedAt: this.nowIso() });
    await this.audit(actor, 'change_mgmt.comm.approved', { item_id: c.id });
    return next ?? c;
  }

  /**
   * Wysylka WYLACZNIE przez ChangeNoticePort, tylko dla zatwierdzonej pozycji zatwierdzonej inicjatywy.
   * Idempotentna: druga wysylka nie wola portu.
   */
  async sendCommItem(itemId: string, actor: ChangeMgmtActor): Promise<CommItem> {
    const c = await this.mustItem(itemId);
    if (c.status === 'sent') return c;
    if (c.status !== 'approved') throw new ChangeMgmtError('CONFLICT', 'Wysylka wymaga zatwierdzonego komunikatu.');
    const ini = await this.mustInitiative(c.initiativeId);
    if (ini.status !== 'approved' && ini.status !== 'rolled_out') throw new ChangeMgmtError('CONFLICT', 'Wysylka wymaga zatwierdzonej inicjatywy.');
    await this.d.notices.send({ itemId: c.id, initiativeId: c.initiativeId, groupName: c.groupName, channel: c.channel, message: c.message, dueOn: c.dueOn });
    const next = await this.d.store.comms.update(c.id, { status: 'sent', sentAt: this.nowIso() });
    await this.audit(actor, 'change_mgmt.comm.sent', { item_id: c.id, channel: c.channel });
    return next ?? c;
  }

  listComms(initiativeId: string): Promise<CommItem[]> {
    return this.d.store.comms.list({ initiativeId });
  }

  // ---------- Adopcja ----------

  /** Pomiar adopcji (ankieta/wskaznik) dla grupy i daty; idempotentny po (inicjatywa, grupa, data). */
  async recordAdoption(initiativeId: string, input: { groupName: string; measuredOn: string; adoptionPct: number }, actor: ChangeMgmtActor): Promise<{ point: AdoptionPoint; created: boolean }> {
    const ini = await this.mustInitiative(initiativeId);
    if (ini.status !== 'approved' && ini.status !== 'rolled_out') throw new ChangeMgmtError('CONFLICT', 'Pomiar adopcji wymaga zatwierdzonej inicjatywy.');
    const groupName = text(input.groupName, 120, 'Nazwa grupy');
    if (!isDate(input.measuredOn ?? '')) throw new ChangeMgmtError('INVALID', 'Data pomiaru: format YYYY-MM-DD.');
    if (!Number.isInteger(input.adoptionPct) || input.adoptionPct < 0 || input.adoptionPct > 100) throw new ChangeMgmtError('INVALID', 'Adopcja: liczba calkowita 0-100.');
    if ((await this.d.store.groups.list({ initiativeId, groupName })).length === 0) throw new ChangeMgmtError('NOT_FOUND', 'Grupa nie wystepuje w ocenie wplywu.');
    const res = await this.d.store.adoption.insert({ id: this.id(), initiativeId, groupName, measuredOn: input.measuredOn, adoptionPct: input.adoptionPct, createdAt: this.nowIso() });
    if (res.created) await this.audit(actor, 'change_mgmt.adoption.recorded', { initiative_id: initiativeId, pct: input.adoptionPct });
    return { point: res.row, created: res.created };
  }

  async adoptionTrend(initiativeId: string): Promise<{ groups: AdoptionTrendGroup[]; overallLatestPct: number | null }> {
    await this.mustInitiative(initiativeId);
    const groups = adoptionTrend(await this.d.store.adoption.list({ initiativeId }));
    const overallLatestPct = groups.length === 0 ? null : Math.round(groups.reduce((s, g) => s + g.latestPct, 0) / groups.length);
    return { groups, overallLatestPct };
  }
}
