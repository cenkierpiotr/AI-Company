import { randomUUID } from 'node:crypto';
import type { AuditSink, Clock } from '@acos/contracts';
import type { InboxSink } from '../policy/engine.js';
import type { ControlsPorts } from './ports.js';
import type { ControlsStore } from './store.js';
import {
  CONTROL_ACTIVATE_INTENT,
  CONTROL_DEFICIENCY_INTENT,
  CONTROL_FREQUENCIES,
  CONTROL_KINDS,
  CONTROLS_AGENT_ID,
  FREQUENCY_DAYS,
  TEST_RESULTS,
  type Control,
  type ControlFrequency,
  type ControlKind,
  type ControlRiskLink,
  type ControlTest,
  type MatrixRow,
  type TestResult,
} from './types.js';

export type ControlsErrorCode = 'NOT_FOUND' | 'INVALID' | 'FORBIDDEN' | 'CONFLICT';
export class ControlsError extends Error {
  constructor(
    readonly code: ControlsErrorCode,
    message: string,
  ) {
    super(message);
    this.name = 'ControlsError';
  }
}

export interface ControlsActor {
  kind: 'human' | 'agent' | 'system';
  id: string;
}

export interface ControlsServiceDeps {
  clock: Clock;
  store: ControlsStore;
  inbox: InboxSink;
  audit: AuditSink;
  ports: ControlsPorts;
  newId?: () => string;
}

const DAY_MS = 86_400_000;

/** Katalog kontroli (COSO). Agent rejestruje, testuje i proponuje; aktywacja i wycofanie kontroli tylko czlowiek. */
export class ControlsService {
  private readonly id: () => string;
  constructor(private readonly d: ControlsServiceDeps) {
    this.id = d.newId ?? randomUUID;
  }

  private nowIso(): string {
    return this.d.clock.now().toISOString();
  }
  private async audit(actor: ControlsActor, action: string, meta: Record<string, unknown>): Promise<void> {
    await this.d.audit.append({ actor, action, meta });
  }
  private requireHuman(actor: ControlsActor, what: string): void {
    if (actor.kind !== 'human') throw new ControlsError('FORBIDDEN', `${what}: wymagana decyzja czlowieka.`);
  }
  private async must(id: string): Promise<Control> {
    const c = await this.d.store.getControl(id);
    if (!c) throw new ControlsError('NOT_FOUND', 'Nie znaleziono kontroli.');
    if (c.status === 'retired') throw new ControlsError('CONFLICT', 'Kontrola wycofana.');
    return c;
  }

  /** Rejestracja kontroli jako szkic; ta sama kontrola (wlasciciel, tytul) drugi raz zwraca istniejaca. Aktywacja idzie do inboxu. */
  async registerControl(
    input: { title: string; objective: string; ownerId: string; kind: ControlKind; frequency: ControlFrequency },
    actor: ControlsActor,
  ): Promise<{ control: Control; created: boolean }> {
    const title = input.title.trim();
    const objective = input.objective.trim();
    if (title.length < 1 || title.length > 200) throw new ControlsError('INVALID', 'Tytul kontroli: 1-200 znakow.');
    if (objective.length < 1 || objective.length > 500) throw new ControlsError('INVALID', 'Cel kontroli: 1-500 znakow.');
    if (!CONTROL_KINDS.includes(input.kind)) throw new ControlsError('INVALID', 'Nieznany rodzaj kontroli.');
    if (!CONTROL_FREQUENCIES.includes(input.frequency)) throw new ControlsError('INVALID', 'Nieznana czestotliwosc kontroli.');
    if (!input.ownerId) throw new ControlsError('INVALID', 'Brak wlasciciela kontroli.');
    const now = this.nowIso();
    const res = await this.d.store.insertControl({
      id: this.id(),
      title,
      objective,
      ownerId: input.ownerId,
      kind: input.kind,
      frequency: input.frequency,
      status: 'draft',
      approvedBy: null,
      createdAt: now,
      updatedAt: now,
    });
    if (res.created) {
      await this.d.inbox.enqueue({
        intentId: this.id(),
        agentId: actor.kind === 'agent' ? actor.id : CONTROLS_AGENT_ID,
        type: CONTROL_ACTIVATE_INTENT,
        requiresContentPreview: true,
        payload: { control_id: res.control.id, kind: input.kind, frequency: input.frequency },
        taint: 'internal',
      });
      await this.audit(actor, 'controls.registered', { control_id: res.control.id });
    }
    return res;
  }

  /** Aktywacja kontroli: tylko czlowiek, i nie wlasciciel kontroli (cztery oczy). */
  async activate(controlId: string, actor: ControlsActor): Promise<Control> {
    this.requireHuman(actor, 'Aktywacja kontroli');
    const c = await this.must(controlId);
    if (c.status === 'active') return c;
    if (actor.id === c.ownerId) throw new ControlsError('FORBIDDEN', 'Wlasciciel nie aktywuje wlasnej kontroli.');
    const next = (await this.d.store.updateControl(c.id, { status: 'active', approvedBy: actor.id, updatedAt: this.nowIso() })) ?? c;
    await this.audit(actor, 'controls.activated', { control_id: c.id });
    return next;
  }

  async retire(controlId: string, actor: ControlsActor): Promise<Control> {
    this.requireHuman(actor, 'Wycofanie kontroli');
    const c = await this.must(controlId);
    const next = (await this.d.store.updateControl(c.id, { status: 'retired', approvedBy: c.approvedBy ?? actor.id, updatedAt: this.nowIso() })) ?? c;
    await this.audit(actor, 'controls.retired', { control_id: c.id });
    return next;
  }

  /** Test skutecznosci (agent lub czlowiek) tylko dla aktywnej kontroli. Wynik partial/ineffective trafia do inboxu jako sygnal dla czlowieka. */
  async recordTest(controlId: string, result: TestResult, evidenceRef: string | null, actor: ControlsActor): Promise<ControlTest> {
    if (!TEST_RESULTS.includes(result)) throw new ControlsError('INVALID', 'Nieznany wynik testu.');
    if (evidenceRef !== null && (evidenceRef.length < 1 || evidenceRef.length > 200)) throw new ControlsError('INVALID', 'Odnosnik do dowodu: 1-200 znakow.');
    const c = await this.must(controlId);
    if (c.status !== 'active') throw new ControlsError('CONFLICT', 'Testowac mozna tylko aktywna kontrole.');
    const t: ControlTest = { id: this.id(), controlId: c.id, result, testedBy: actor.id, testedAt: this.nowIso(), evidenceRef };
    await this.d.store.insertTest(t);
    if (result !== 'effective') {
      await this.d.inbox.enqueue({
        intentId: this.id(),
        agentId: actor.kind === 'agent' ? actor.id : CONTROLS_AGENT_ID,
        type: CONTROL_DEFICIENCY_INTENT,
        requiresContentPreview: true,
        payload: { control_id: c.id, result },
        taint: 'internal',
      });
    }
    await this.audit(actor, 'controls.tested', { control_id: c.id, result });
    return t;
  }

  /** Powiazanie kontroli z ryzykiem (ryzyko musi istniec w porcie). Idempotentne. */
  async linkRisk(controlId: string, riskId: string, actor: ControlsActor): Promise<{ link: ControlRiskLink; created: boolean }> {
    if (!riskId) throw new ControlsError('INVALID', 'Brak identyfikatora ryzyka.');
    const c = await this.must(controlId);
    if (!(await this.d.ports.risks.exists(riskId))) throw new ControlsError('NOT_FOUND', 'Nie znaleziono ryzyka.');
    const res = await this.d.store.insertLink({ controlId: c.id, riskId, createdAt: this.nowIso() });
    if (res.created) await this.audit(actor, 'controls.risk_linked', { control_id: c.id, risk_id: riskId });
    return res;
  }

  /** Aktywne kontrole bez testu w oknie czestotliwosci (lub nigdy nietestowane). */
  async overdueTests(): Promise<Control[]> {
    const now = this.d.clock.now().getTime();
    const out: Control[] = [];
    for (const c of await this.d.store.listControls()) {
      if (c.status !== 'active') continue;
      const last = (await this.d.store.listTests(c.id))[0];
      if (!last || now - new Date(last.testedAt).getTime() > FREQUENCY_DAYS[c.frequency] * DAY_MS) out.push(c);
    }
    return out;
  }

  /** Macierz ryzyko-kontrole dla otwartych ryzyk. Pokryte = aktywna kontrola z ostatnim testem effective (fail closed). */
  async matrix(): Promise<MatrixRow[]> {
    const rows: MatrixRow[] = [];
    for (const riskId of await this.d.ports.risks.listOpen()) {
      const controls: MatrixRow['controls'] = [];
      for (const cid of await this.d.store.linksForRisk(riskId)) {
        const c = await this.d.store.getControl(cid);
        if (!c || c.status !== 'active') continue;
        controls.push({ controlId: cid, lastResult: (await this.d.store.listTests(cid))[0]?.result ?? null });
      }
      rows.push({ riskId, controls, uncovered: !controls.some((x) => x.lastResult === 'effective') });
    }
    return rows;
  }

  /** Ryzyka bez skutecznej kontroli. */
  async uncoveredRisks(): Promise<string[]> {
    return (await this.matrix()).filter((r) => r.uncovered).map((r) => r.riskId);
  }

  async listControls(): Promise<Control[]> {
    return this.d.store.listControls();
  }
  async testHistory(controlId: string): Promise<ControlTest[]> {
    return this.d.store.listTests(controlId);
  }
}
