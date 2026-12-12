import { randomUUID } from 'node:crypto';
import type { AuditSink, Clock } from '@acos/contracts';
import type { InboxSink } from '../policy/engine.js';
import { isDate, type Actor, type ProjectDirectory, type ProjectRef } from '../table-kit/table.js';
import type { NotifyPort } from './ports.js';
import type { AgileStore } from './store.js';
import {
  AGILE_RETRO_ACTION_INTENT,
  AGILE_RETRO_AGENT_ID,
  AGILE_SPRINT_CLOSE_INTENT,
  AGILE_SPRINT_PLANNER_ID,
  FIBONACCI_POINTS,
  RETRO_KINDS,
  type BacklogItem,
  type BurndownPoint,
  type RetroKind,
  type Sprint,
  type SprintRetro,
  type SprintRetroItem,
} from './types.js';

export type AgileErrorCode = 'NOT_FOUND' | 'INVALID' | 'FORBIDDEN' | 'CONFLICT';
export class AgileError extends Error {
  constructor(
    readonly code: AgileErrorCode,
    message: string,
  ) {
    super(message);
    this.name = 'AgileError';
  }
}
export type AgileActor = Actor;

export interface AgileServiceDeps {
  clock: Clock;
  store: AgileStore;
  projects: ProjectDirectory;
  notify: NotifyPort;
  inbox: InboxSink;
  audit: AuditSink;
  newId?: () => string;
}

const DAY_MS = 86_400_000;
const DEFAULT_PRIORITY = 1000;

const text = (v: string, max: number, what: string): string => {
  const t = (v ?? '').trim();
  if (t.length < 1 || t.length > max) throw new AgileError('INVALID', `${what}: 1-${String(max)} znakow.`);
  return t;
};
const priorityOf = (n: number | undefined): number => {
  if (n === undefined) return DEFAULT_PRIORITY;
  if (!Number.isInteger(n) || n < 1 || n > 100000) throw new AgileError('INVALID', 'Priorytet: liczba calkowita 1-100000.');
  return n;
};

/** Numer dnia (od 1970-01-01) z daty YYYY-MM-DD. */
const dayNumber = (s: string): number => Math.round(Date.parse(`${s}T00:00:00Z`) / DAY_MS);
/** Data YYYY-MM-DD z numeru dnia (algorytm civil_from_days, bez obiektu Date). */
const dayToDate = (n: number): string => {
  const z = n + 719468;
  const era = Math.floor(z / 146097);
  const doe = z - era * 146097;
  const yoe = Math.floor((doe - Math.floor(doe / 1460) + Math.floor(doe / 36524) - Math.floor(doe / 146096)) / 365);
  const doy = doe - (365 * yoe + Math.floor(yoe / 4) - Math.floor(yoe / 100));
  const mp = Math.floor((5 * doy + 2) / 153);
  const d = doy - Math.floor((153 * mp + 2) / 5) + 1;
  const m = mp < 10 ? mp + 3 : mp - 9;
  const y = yoe + era * 400 + (m <= 2 ? 1 : 0);
  return `${String(y).padStart(4, '0')}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
};

/**
 * Burndown (czysta funkcja): dla kazdego dnia sprintu (wlacznie) idealna linia i pozostale punkty.
 * done = wpisy ukonczenia (data + punkty); wpisy spoza zakresu dni licza sie od pierwszego dnia, ktory je obejmuje.
 */
export function burndown(totalPoints: number, startOn: string, endOn: string, done: { on: string; points: number }[]): BurndownPoint[] {
  if (!isDate(startOn) || !isDate(endOn) || dayNumber(startOn) >= dayNumber(endOn)) throw new AgileError('INVALID', 'Zakres dat sprintu: start < koniec.');
  if (!Number.isFinite(totalPoints) || totalPoints < 0) throw new AgileError('INVALID', 'Suma punktow musi byc nieujemna.');
  const s = dayNumber(startOn);
  const span = dayNumber(endOn) - s;
  const out: BurndownPoint[] = [];
  for (let i = 0; i <= span; i += 1) {
    const date = dayToDate(s + i);
    const burned = done.filter((d) => d.on <= date).reduce((a, d) => a + d.points, 0);
    out.push({ date, ideal: Math.round(totalPoints * (1 - i / span) * 100) / 100, remaining: Math.max(0, totalPoints - burned) });
  }
  return out;
}

/** Backlog, sprinty i retrospektywy. Start i zamkniecie sprintu oraz akcje z retro to decyzje czlowieka; agent tylko proponuje. */
export class AgileService {
  private readonly id: () => string;
  constructor(private readonly d: AgileServiceDeps) {
    this.id = d.newId ?? randomUUID;
  }

  private nowIso(): string {
    return this.d.clock.now().toISOString();
  }
  private async audit(actor: AgileActor, action: string, meta: Record<string, unknown>): Promise<void> {
    await this.d.audit.append({ actor, action, meta });
  }
  private requireHuman(actor: AgileActor, what: string): void {
    if (actor.kind !== 'human') throw new AgileError('FORBIDDEN', `${what}: wymagana decyzja czlowieka.`);
  }
  private async project(id: string): Promise<ProjectRef> {
    const p = id ? await this.d.projects.get(id) : undefined;
    if (!p) throw new AgileError('NOT_FOUND', 'Nie znaleziono projektu.');
    return p;
  }
  private async mustItem(id: string): Promise<BacklogItem> {
    const i = await this.d.store.items.get(id);
    if (!i) throw new AgileError('NOT_FOUND', 'Nie znaleziono pozycji backlogu.');
    return i;
  }
  private async mustSprint(id: string): Promise<Sprint> {
    const s = await this.d.store.sprints.get(id);
    if (!s) throw new AgileError('NOT_FOUND', 'Nie znaleziono sprintu.');
    return s;
  }

  // ---------- Backlog ----------

  async addItem(input: { projectId: string; title: string; description: string; points: number; priority?: number; ownerRef?: string }, actor: AgileActor): Promise<{ item: BacklogItem; created: boolean }> {
    const title = text(input.title, 200, 'Tytul pozycji');
    const description = text(input.description, 2000, 'Opis pozycji');
    if (!FIBONACCI_POINTS.includes(input.points)) throw new AgileError('INVALID', 'Story points: 1, 2, 3, 5, 8, 13 lub 21.');
    const priority = priorityOf(input.priority);
    const p = await this.project(input.projectId);
    const now = this.nowIso();
    const res = await this.d.store.items.insert({
      id: this.id(),
      projectId: p.id,
      projectTitle: p.title,
      title,
      description,
      points: input.points,
      priority,
      status: 'backlog',
      sprintId: null,
      ownerRef: input.ownerRef ?? null,
      doneOn: null,
      createdAt: now,
      updatedAt: now,
    });
    if (res.created) await this.audit(actor, 'agile.item.added', { item_id: res.row.id, project_id: p.id, points: input.points });
    return { item: res.row, created: res.created };
  }

  /** Zmiana priorytetu (1 = najwazniejsze); dozwolona dla agenta i czlowieka, nie dla ukonczonych. */
  async reprioritize(itemId: string, priority: number, actor: AgileActor): Promise<BacklogItem> {
    const pr = priorityOf(priority);
    const i = await this.mustItem(itemId);
    if (i.status === 'done') throw new AgileError('CONFLICT', 'Pozycja ukonczona.');
    const next = await this.d.store.items.update(itemId, { priority: pr, updatedAt: this.nowIso() });
    await this.audit(actor, 'agile.item.reprioritized', { item_id: itemId, priority: pr });
    return next ?? i;
  }

  /** Backlog projektu posortowany wg priorytetu (potem kolejnosci dodania). */
  async listBacklog(projectId: string): Promise<BacklogItem[]> {
    const all = await this.d.store.items.list({ projectId, status: 'backlog' });
    return all.map((x, idx) => ({ x, idx })).sort((a, b) => a.x.priority - b.x.priority || a.idx - b.idx).map((e) => e.x);
  }

  // ---------- Sprinty ----------

  async createSprint(input: { projectId: string; name: string; goal: string; startOn: string; endOn: string }, actor: AgileActor): Promise<{ sprint: Sprint; created: boolean }> {
    const name = text(input.name, 200, 'Nazwa sprintu');
    const goal = text(input.goal, 1000, 'Cel sprintu');
    if (!isDate(input.startOn) || !isDate(input.endOn)) throw new AgileError('INVALID', 'Daty sprintu: RRRR-MM-DD.');
    if (dayNumber(input.startOn) >= dayNumber(input.endOn)) throw new AgileError('INVALID', 'Start sprintu musi byc przed koncem.');
    const p = await this.project(input.projectId);
    const res = await this.d.store.sprints.insert({
      id: this.id(),
      projectId: p.id,
      projectTitle: p.title,
      name,
      goal,
      startOn: input.startOn,
      endOn: input.endOn,
      status: 'planned',
      startedBy: null,
      closedBy: null,
      createdAt: this.nowIso(),
    });
    if (res.created) await this.audit(actor, 'agile.sprint.created', { sprint_id: res.row.id, project_id: p.id });
    return { sprint: res.row, created: res.created };
  }

  /** Przypisanie pozycji z backlogu do sprintu planowanego (agent lub czlowiek); idempotentne. */
  async assignItem(sprintId: string, itemId: string, actor: AgileActor): Promise<BacklogItem> {
    const s = await this.mustSprint(sprintId);
    const i = await this.mustItem(itemId);
    if (s.projectId !== i.projectId) throw new AgileError('INVALID', 'Pozycja i sprint naleza do roznych projektow.');
    if (i.sprintId === sprintId && i.status === 'in_sprint') return i;
    if (s.status !== 'planned') throw new AgileError('CONFLICT', 'Pozycje mozna dodawac tylko do sprintu planowanego.');
    if (i.status !== 'backlog') throw new AgileError('CONFLICT', 'Pozycja nie jest w backlogu.');
    const next = await this.d.store.items.update(itemId, { status: 'in_sprint', sprintId, updatedAt: this.nowIso() });
    await this.audit(actor, 'agile.item.assigned', { item_id: itemId, sprint_id: sprintId });
    return next ?? i;
  }

  /** Start sprintu: tylko czlowiek; sprint musi miec pozycje, a projekt nie moze miec innego aktywnego. */
  async startSprint(sprintId: string, actor: AgileActor): Promise<Sprint> {
    this.requireHuman(actor, 'Start sprintu');
    const s = await this.mustSprint(sprintId);
    if (s.status === 'active') return s;
    if (s.status !== 'planned') throw new AgileError('CONFLICT', 'Sprint zamkniety.');
    if ((await this.d.store.items.list({ sprintId })).length === 0) throw new AgileError('CONFLICT', 'Sprint bez pozycji.');
    if ((await this.d.store.sprints.list({ projectId: s.projectId, status: 'active' })).length > 0) throw new AgileError('CONFLICT', 'Projekt ma juz aktywny sprint.');
    const next = await this.d.store.sprints.update(sprintId, { status: 'active', startedBy: actor.id });
    await this.audit(actor, 'agile.sprint.started', { sprint_id: sprintId });
    await this.d.notify.sprintChanged({ sprintId, projectId: s.projectId, name: s.name, event: 'started' });
    return next ?? s;
  }

  /** Oznaczenie pozycji jako ukonczonej (data z zegara) w aktywnym sprincie. */
  async markDone(itemId: string, actor: AgileActor): Promise<BacklogItem> {
    const i = await this.mustItem(itemId);
    if (i.status === 'done') return i;
    const s = i.sprintId ? await this.d.store.sprints.get(i.sprintId) : undefined;
    if (i.status !== 'in_sprint' || !s || s.status !== 'active') throw new AgileError('CONFLICT', 'Pozycja musi byc w aktywnym sprincie.');
    const now = this.nowIso();
    const next = await this.d.store.items.update(itemId, { status: 'done', doneOn: now.slice(0, 10), updatedAt: now });
    await this.audit(actor, 'agile.item.done', { item_id: itemId, sprint_id: s.id });
    return next ?? i;
  }

  /** Propozycja zamkniecia sprintu (agent): trafia do inboxa, nic sie nie zmienia do decyzji czlowieka. */
  async proposeSprintClose(sprintId: string, actor: AgileActor): Promise<{ proposed: true; open: number; donePoints: number }> {
    const s = await this.mustSprint(sprintId);
    if (s.status !== 'active') throw new AgileError('CONFLICT', 'Zamknac mozna tylko aktywny sprint.');
    const items = await this.d.store.items.list({ sprintId });
    const open = items.filter((x) => x.status !== 'done').length;
    const donePoints = items.filter((x) => x.status === 'done').reduce((a, x) => a + x.points, 0);
    await this.d.inbox.enqueue({
      intentId: s.id,
      agentId: actor.kind === 'agent' ? actor.id : AGILE_SPRINT_PLANNER_ID,
      type: AGILE_SPRINT_CLOSE_INTENT,
      requiresContentPreview: true,
      payload: { sprintId: s.id, projectId: s.projectId, name: s.name, open, donePoints },
    });
    await this.audit(actor, 'agile.sprint.close_proposed', { sprint_id: sprintId, open, done_points: donePoints });
    return { proposed: true, open, donePoints };
  }

  /** Zamkniecie sprintu: tylko czlowiek. Nieukonczone pozycje wracaja do backlogu. */
  async closeSprint(sprintId: string, actor: AgileActor): Promise<Sprint> {
    this.requireHuman(actor, 'Zamkniecie sprintu');
    const s = await this.mustSprint(sprintId);
    if (s.status === 'closed') return s;
    if (s.status !== 'active') throw new AgileError('CONFLICT', 'Zamknac mozna tylko aktywny sprint.');
    const now = this.nowIso();
    for (const i of await this.d.store.items.list({ sprintId })) {
      if (i.status !== 'done') await this.d.store.items.update(i.id, { status: 'backlog', sprintId: null, updatedAt: now });
    }
    const next = await this.d.store.sprints.update(sprintId, { status: 'closed', closedBy: actor.id });
    await this.audit(actor, 'agile.sprint.closed', { sprint_id: sprintId });
    await this.d.notify.sprintChanged({ sprintId, projectId: s.projectId, name: s.name, event: 'closed' });
    return next ?? s;
  }

  /** Velocity = suma punktow pozycji done w sprincie. */
  async velocity(sprintId: string): Promise<{ sprintId: string; velocity: number; doneItems: number; totalItems: number }> {
    await this.mustSprint(sprintId);
    const items = await this.d.store.items.list({ sprintId });
    const done = items.filter((x) => x.status === 'done');
    return { sprintId, velocity: done.reduce((a, x) => a + x.points, 0), doneItems: done.length, totalItems: items.length };
  }

  /** Burndown sprintu; po zamknieciu liczy tylko pozycje ukonczone (reszta wrocila do backlogu). */
  async burndown(sprintId: string): Promise<BurndownPoint[]> {
    const s = await this.mustSprint(sprintId);
    const items = await this.d.store.items.list({ sprintId });
    const total = items.reduce((a, x) => a + x.points, 0);
    const done = items.filter((x) => x.status === 'done' && x.doneOn).map((x) => ({ on: x.doneOn ?? s.startOn, points: x.points }));
    return burndown(total, s.startOn, s.endOn, done);
  }

  // ---------- Retrospektywa sprintu ----------

  /** Otwarcie retro dla zamknietego sprintu; jedna retro na sprint (idempotentnie). */
  async openRetro(sprintId: string, actor: AgileActor): Promise<{ retro: SprintRetro; created: boolean }> {
    const s = await this.mustSprint(sprintId);
    if (s.status !== 'closed') throw new AgileError('CONFLICT', 'Retrospektywa dopiero po zamknieciu sprintu.');
    const res = await this.d.store.retros.insert({ id: this.id(), sprintId, projectId: s.projectId, status: 'open', closedBy: null, createdAt: this.nowIso() });
    if (res.created) await this.audit(actor, 'agile.retro.opened', { retro_id: res.row.id, sprint_id: sprintId });
    return { retro: res.row, created: res.created };
  }

  private async mustRetro(id: string): Promise<SprintRetro> {
    const r = await this.d.store.retros.get(id);
    if (!r) throw new AgileError('NOT_FOUND', 'Nie znaleziono retrospektywy.');
    return r;
  }

  /** Wpis retro. Akcja zawsze startuje jako proponowana i idzie do inboxa; zatwierdza ja czlowiek. */
  async addRetroItem(retroId: string, kind: RetroKind, body: string, actor: AgileActor): Promise<{ item: SprintRetroItem; created: boolean }> {
    if (!RETRO_KINDS.includes(kind)) throw new AgileError('INVALID', 'Nieznany rodzaj wpisu.');
    const b = text(body, 1000, 'Wpis');
    const r = await this.mustRetro(retroId);
    if (r.status === 'closed') throw new AgileError('CONFLICT', 'Retrospektywa zamknieta.');
    const res = await this.d.store.retroItems.insert({ id: this.id(), retroId, kind, body: b, status: kind === 'action' ? 'proposed' : 'recorded', decidedBy: null, createdAt: this.nowIso() });
    if (res.created) {
      if (kind === 'action') {
        await this.d.inbox.enqueue({
          intentId: res.row.id,
          agentId: actor.kind === 'agent' ? actor.id : AGILE_RETRO_AGENT_ID,
          type: AGILE_RETRO_ACTION_INTENT,
          requiresContentPreview: true,
          payload: { itemId: res.row.id, retroId, sprintId: r.sprintId, body: b },
        });
      }
      await this.audit(actor, 'agile.retro.item_added', { retro_id: retroId, kind });
    }
    return { item: res.row, created: res.created };
  }

  /** Zatwierdzenie lub odrzucenie proponowanej akcji: tylko czlowiek. */
  async decideAction(itemId: string, approve: boolean, actor: AgileActor): Promise<SprintRetroItem> {
    this.requireHuman(actor, 'Decyzja o akcji z retro');
    const it = await this.d.store.retroItems.get(itemId);
    if (!it) throw new AgileError('NOT_FOUND', 'Nie znaleziono wpisu retro.');
    if (it.kind !== 'action' || it.status !== 'proposed') throw new AgileError('CONFLICT', 'Wpis nie jest proponowana akcja.');
    const next = await this.d.store.retroItems.update(itemId, { status: approve ? 'approved' : 'rejected', decidedBy: actor.id });
    await this.audit(actor, approve ? 'agile.retro.action_approved' : 'agile.retro.action_rejected', { item_id: itemId });
    return next ?? it;
  }

  /** Zamkniecie retro (czlowiek): wymaga wpisow i rozstrzygniecia wszystkich proponowanych akcji. */
  async closeRetro(retroId: string, actor: AgileActor): Promise<SprintRetro> {
    this.requireHuman(actor, 'Zamkniecie retrospektywy');
    const r = await this.mustRetro(retroId);
    if (r.status === 'closed') return r;
    const items = await this.d.store.retroItems.list({ retroId });
    if (items.length === 0) throw new AgileError('CONFLICT', 'Retrospektywa bez wpisow.');
    if (items.some((x) => x.status === 'proposed')) throw new AgileError('CONFLICT', 'Sa nierozstrzygniete akcje.');
    const next = await this.d.store.retros.update(retroId, { status: 'closed', closedBy: actor.id });
    await this.audit(actor, 'agile.retro.closed', { retro_id: retroId });
    return next ?? r;
  }
}
