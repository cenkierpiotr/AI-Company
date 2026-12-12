import { randomUUID } from 'node:crypto';
import type { AuditSink, Clock } from '@acos/contracts';
import type { InboxSink } from '../policy/engine.js';
import { downtimeKey, type MaintenanceSchedulingPort } from './ports.js';
import type { MaintenanceStore } from './store.js';
import {
  DATE_RE,
  MAINTENANCE_AGENT_ID,
  MAINTENANCE_DOWNTIME_INTENT,
  MAX_CADENCE_DAYS,
  MAX_DUE_WINDOW_DAYS,
  MaintenanceError,
  REF,
  type Actor,
  type Asset,
  type AssetKind,
  type InspectionPlan,
  type WorkOrder,
  type WorkOrderKind,
  type WorkOrderPriority,
} from './types.js';

export interface MaintenanceServiceDeps {
  clock: Clock;
  store: MaintenanceStore;
  inbox: InboxSink;
  audit: AuditSink;
  scheduling: MaintenanceSchedulingPort;
  newId?: () => string;
}

const KINDS: readonly AssetKind[] = ['machine', 'vehicle', 'building', 'tool'];
const WO_KINDS: readonly WorkOrderKind[] = ['corrective', 'preventive'];
const PRIORITIES: readonly WorkOrderPriority[] = ['low', 'normal', 'high'];
const DAY_MS = 86_400_000;
const validDate = (s: string): boolean => DATE_RE.test(s) && !Number.isNaN(Date.parse(`${s}T00:00:00Z`)) && new Date(`${s}T00:00:00Z`).toISOString().slice(0, 10) === s;
const addDays = (date: string, days: number): string => new Date(Date.parse(`${date}T00:00:00Z`) + days * DAY_MS).toISOString().slice(0, 10);

/**
 * Utrzymanie ruchu: aktywa, plany przegladow, zlecenia serwisowe. Agent rejestruje, planuje i proponuje przestoj;
 * zatwierdzenie przestoju (port CMMS) i zamkniecie zlecenia wykonuje WYLACZNIE czlowiek (agent dostaje FORBIDDEN).
 */
export class MaintenanceService {
  private readonly id: () => string;
  constructor(private readonly d: MaintenanceServiceDeps) {
    this.id = d.newId ?? randomUUID;
  }

  private nowIso(): string {
    return this.d.clock.now().toISOString();
  }
  private today(): string {
    return this.nowIso().slice(0, 10);
  }
  private async audit(actor: Actor, action: string, meta: Record<string, unknown>): Promise<void> {
    await this.d.audit.append({ actor, action, meta });
  }
  private human(actor: Actor, what: string): void {
    if (actor.kind !== 'human') throw new MaintenanceError('FORBIDDEN', `${what}: wymagana decyzja czlowieka.`);
  }
  private async mustOrder(id: string): Promise<WorkOrder> {
    const o = await this.d.store.getOrder(id);
    if (!o) throw new MaintenanceError('NOT_FOUND', 'Nie znaleziono zlecenia serwisowego.');
    return o;
  }

  // --- aktywa i plany przegladow ---

  async registerAsset(actor: Actor, input: { ref: string; kind: AssetKind }): Promise<{ asset: Asset; created: boolean }> {
    if (!REF.test(input.ref) || !KINDS.includes(input.kind)) throw new MaintenanceError('INVALID', 'Niepoprawny kod lub rodzaj aktywa.');
    const res = await this.d.store.insertAsset({ id: this.id(), ref: input.ref, kind: input.kind, createdAt: this.nowIso() });
    if (!res.created) {
      if (res.asset.kind !== input.kind) throw new MaintenanceError('CONFLICT', 'Aktywo o tym kodzie istnieje z innymi danymi.');
      return res;
    }
    await this.audit(actor, 'maintenance.asset.registered', { subject_id: res.asset.id });
    return res;
  }

  async createInspectionPlan(actor: Actor, input: { ref: string; assetId: string; cadenceDays: number; firstDue: string }): Promise<{ plan: InspectionPlan; created: boolean }> {
    if (!REF.test(input.ref)) throw new MaintenanceError('INVALID', 'Niepoprawny kod planu.');
    if (!Number.isInteger(input.cadenceDays) || input.cadenceDays < 1 || input.cadenceDays > MAX_CADENCE_DAYS) throw new MaintenanceError('INVALID', `Czestotliwosc: 1-${MAX_CADENCE_DAYS} dni.`);
    if (!validDate(input.firstDue)) throw new MaintenanceError('INVALID', 'Data w formacie RRRR-MM-DD.');
    if (input.firstDue < this.today()) throw new MaintenanceError('INVALID', 'Pierwszy termin w przeszlosci.');
    if (!(await this.d.store.getAsset(input.assetId))) throw new MaintenanceError('NOT_FOUND', 'Nie znaleziono aktywa.');
    const res = await this.d.store.insertPlan({ id: this.id(), ref: input.ref, assetId: input.assetId, cadenceDays: input.cadenceDays, nextDue: input.firstDue, lastDone: null, createdAt: this.nowIso() });
    if (!res.created) {
      if (res.plan.assetId !== input.assetId || res.plan.cadenceDays !== input.cadenceDays) throw new MaintenanceError('CONFLICT', 'Plan o tym kodzie istnieje z innymi danymi.');
      return res;
    }
    await this.audit(actor, 'maintenance.inspection_plan.created', { subject_id: res.plan.id });
    return res;
  }

  /** Przeglady do wykonania: termin nie pozniej niz dzis + okno (dni), najpierw najstarsze. */
  async dueInspections(withinDays: number): Promise<InspectionPlan[]> {
    if (!Number.isInteger(withinDays) || withinDays < 0 || withinDays > MAX_DUE_WINDOW_DAYS) throw new MaintenanceError('INVALID', `Okno: 0-${MAX_DUE_WINDOW_DAYS} dni.`);
    const limit = addDays(this.today(), withinDays);
    return (await this.d.store.listPlans()).filter((p) => p.nextDue <= limit).sort((a, b) => a.nextDue.localeCompare(b.nextDue) || a.ref.localeCompare(b.ref));
  }

  /** Odnotowanie przegladu: log idempotentny po (plan, data); kolejny termin = data przegladu + czestotliwosc. */
  async recordInspection(actor: Actor, planId: string, doneOn: string): Promise<InspectionPlan> {
    if (!validDate(doneOn)) throw new MaintenanceError('INVALID', 'Data w formacie RRRR-MM-DD.');
    if (doneOn > this.today()) throw new MaintenanceError('INVALID', 'Przeglad nie moze byc w przyszlosci.');
    const plan = await this.d.store.getPlan(planId);
    if (!plan) throw new MaintenanceError('NOT_FOUND', 'Nie znaleziono planu przegladow.');
    const isNew = await this.d.store.insertInspectionLog(planId, doneOn, actor.id, this.nowIso());
    if (!isNew) return plan;
    if (plan.lastDone !== null && doneOn <= plan.lastDone) return plan;
    const next = await this.d.store.updatePlanSchedule(planId, addDays(doneOn, plan.cadenceDays), doneOn);
    if (!next) throw new MaintenanceError('NOT_FOUND', 'Nie znaleziono planu przegladow.');
    await this.audit(actor, 'maintenance.inspection.recorded', { subject_id: planId, done_on: doneOn });
    return next;
  }

  // --- zlecenia serwisowe ---

  async createWorkOrder(actor: Actor, input: { ref: string; assetId: string; kind: WorkOrderKind; priority: WorkOrderPriority }): Promise<{ order: WorkOrder; created: boolean }> {
    if (!REF.test(input.ref) || !WO_KINDS.includes(input.kind) || !PRIORITIES.includes(input.priority)) throw new MaintenanceError('INVALID', 'Niepoprawny kod, rodzaj lub priorytet zlecenia.');
    if (!(await this.d.store.getAsset(input.assetId))) throw new MaintenanceError('NOT_FOUND', 'Nie znaleziono aktywa.');
    const res = await this.d.store.insertOrder({
      id: this.id(),
      ref: input.ref,
      assetId: input.assetId,
      kind: input.kind,
      priority: input.priority,
      status: 'reported',
      plannedDate: null,
      approvedBy: null,
      completedBy: null,
      dispatchRef: null,
      createdAt: this.nowIso(),
    });
    if (!res.created) {
      const o = res.order;
      if (o.assetId !== input.assetId || o.kind !== input.kind || o.priority !== input.priority) throw new MaintenanceError('CONFLICT', 'Zlecenie o tym kodzie istnieje z innymi danymi.');
      return res;
    }
    await this.audit(actor, 'maintenance.work_order.created', { subject_id: res.order.id });
    return res;
  }

  async planWorkOrder(actor: Actor, orderId: string, date: string): Promise<WorkOrder> {
    if (!validDate(date)) throw new MaintenanceError('INVALID', 'Data w formacie RRRR-MM-DD.');
    if (date < this.today()) throw new MaintenanceError('INVALID', 'Termin w przeszlosci.');
    const o = await this.mustOrder(orderId);
    if (o.status !== 'reported' && o.status !== 'planned') throw new MaintenanceError('CONFLICT', `Zlecenie w statusie ${o.status} nie moze byc planowane.`);
    const next = await this.d.store.updateOrder(orderId, o.status, { status: 'planned', plannedDate: date });
    if (!next) throw new MaintenanceError('CONFLICT', 'Zlecenie zmienilo status.');
    await this.audit(actor, 'maintenance.work_order.planned', { subject_id: orderId });
    return next;
  }

  /** Propozycja przestoju (intent + inbox). Powtorka nie dubluje propozycji. */
  async proposeDowntime(actor: Actor, orderId: string): Promise<{ order: WorkOrder; intentId: string | null }> {
    const o = await this.mustOrder(orderId);
    if (o.status === 'downtime_proposed') return { order: o, intentId: null };
    if (o.status !== 'planned') throw new MaintenanceError('CONFLICT', 'Do propozycji przestoju zlecenie musi byc zaplanowane.');
    const asset = await this.d.store.getAsset(o.assetId);
    const next = await this.d.store.updateOrder(orderId, 'planned', { status: 'downtime_proposed' });
    if (!next) throw new MaintenanceError('CONFLICT', 'Zlecenie zmienilo status.');
    const intentId = this.id();
    await this.d.inbox.enqueue({
      intentId,
      agentId: actor.kind === 'agent' ? actor.id : MAINTENANCE_AGENT_ID,
      type: MAINTENANCE_DOWNTIME_INTENT,
      requiresContentPreview: true,
      payload: { work_order_id: orderId, work_order_ref: o.ref, asset_ref: asset?.ref ?? null, priority: o.priority, planned_date: o.plannedDate },
      taint: 'internal',
    });
    await this.audit(actor, 'maintenance.work_order.downtime_proposed', { subject_id: orderId, intent_id: intentId });
    return { order: next, intentId };
  }

  /** Zatwierdzenie przestoju: tylko czlowiek. Port CMMS idempotentny; porazka portu zostawia status `downtime_proposed` do ponowienia. */
  async approveDowntime(actor: Actor, orderId: string): Promise<WorkOrder> {
    this.human(actor, 'Zatwierdzenie przestoju');
    const o = await this.mustOrder(orderId);
    if (o.status === 'scheduled' || o.status === 'done') return o;
    if (o.status !== 'downtime_proposed') throw new MaintenanceError('CONFLICT', 'Zlecenie nie czeka na zatwierdzenie przestoju.');
    let receipt;
    try {
      receipt = await this.d.scheduling.scheduleDowntime({ orderRef: o.ref, idempotencyKey: downtimeKey(o.id, o.ref) });
    } catch {
      throw new MaintenanceError('DISPATCH_FAILED', 'Nie udalo sie zaplanowac przestoju; ponow (operacja jest idempotentna).');
    }
    const next = await this.d.store.updateOrder(orderId, 'downtime_proposed', { status: 'scheduled', approvedBy: actor.id, dispatchRef: receipt.dispatchRef });
    if (!next) throw new MaintenanceError('CONFLICT', 'Zlecenie zmienilo status.');
    await this.audit(actor, 'maintenance.work_order.downtime_approved', { subject_id: orderId, dispatch_ref: receipt.dispatchRef });
    return next;
  }

  /** Zamkniecie zlecenia: tylko czlowiek; powtorka na zamknietym zwraca je bez zmian. */
  async completeWorkOrder(actor: Actor, orderId: string): Promise<WorkOrder> {
    this.human(actor, 'Zamkniecie zlecenia serwisowego');
    const o = await this.mustOrder(orderId);
    if (o.status === 'done') return o;
    if (o.status !== 'scheduled') throw new MaintenanceError('CONFLICT', 'Zamknac mozna tylko zlecenie z zatwierdzonym przestojem.');
    const next = await this.d.store.updateOrder(orderId, 'scheduled', { status: 'done', completedBy: actor.id });
    if (!next) throw new MaintenanceError('CONFLICT', 'Zlecenie zmienilo status.');
    await this.audit(actor, 'maintenance.work_order.completed', { subject_id: orderId });
    return next;
  }
}
