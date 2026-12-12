import { randomUUID } from 'node:crypto';
import { createError, type ActionableError, type AuditSink, type Clock } from '@acos/contracts';
import type { ModeGates } from '@acos/connector-sdk';

// M4-T01: bramki zgodnosci (DPIA, DPA, flaga execute). Fail closed: brak danych = zamkniete.
// Zmiana tylko przez admina, kazda zmiana w audycie (metadane, bez tresci); blad audytu cofa zmiane.

export type ExecuteChannel = 'email-out';
export type DpiaStatus = 'pending' | 'approved';

export interface GateState {
  dpia: DpiaStatus;
  dpaSignedAt: Date | null;
  executeAllowed: Partial<Record<ExecuteChannel, boolean>>;
}

export interface GateStore {
  load(): Promise<GateState>;
  save(state: GateState, updatedBy: string, at: Date): Promise<void>;
}

export class InMemoryGateStore implements GateStore {
  private state: GateState = { dpia: 'pending', dpaSignedAt: null, executeAllowed: {} };
  async load(): Promise<GateState> {
    return { ...this.state, executeAllowed: { ...this.state.executeAllowed } };
  }
  async save(state: GateState): Promise<void> {
    this.state = { ...state, executeAllowed: { ...state.executeAllowed } };
  }
}

export type GateActor =
  | { kind: 'human'; id: string; role: 'admin' | 'approver' | 'viewer' | 'compliance' }
  | { kind: 'agent'; id: string };

const CHANNELS: readonly ExecuteChannel[] = ['email-out'];

export class ComplianceGates {
  constructor(
    private readonly store: GateStore,
    private readonly audit: AuditSink,
    private readonly clock: Pick<Clock, 'now'>,
  ) {}

  async snapshot(): Promise<GateState> {
    return this.store.load();
  }

  async executeAllowed(channel: ExecuteChannel): Promise<boolean> {
    const s = await this.store.load();
    return s.executeAllowed[channel] === true;
  }

  /** Czy kanal moze wyslac naprawde: flaga + DPIA zatwierdzone + podpisany DPA. */
  async isOpen(channel: ExecuteChannel): Promise<boolean> {
    const s = await this.store.load();
    return s.executeAllowed[channel] === true && s.dpia === 'approved' && s.dpaSignedAt !== null;
  }

  async modeGates(): Promise<ModeGates> {
    return { executeAllowed: await this.isOpen('email-out') };
  }

  async setExecuteAllowed(actor: GateActor, channel: ExecuteChannel, value: boolean): Promise<void> {
    if (!CHANNELS.includes(channel)) {
      throw gateErr({ code: 'VALIDATION_FAILED', message: 'execute dotyczy tylko kanalu email-out' });
    }
    await this.change(actor, `execute_allowed.${channel}`, (s) => {
      const from = s.executeAllowed[channel] === true;
      s.executeAllowed[channel] = value;
      return { from, to: value };
    });
  }

  async setDpia(actor: GateActor, value: DpiaStatus): Promise<void> {
    await this.change(actor, 'dpia', (s) => {
      const from = s.dpia;
      s.dpia = value;
      return { from, to: value };
    });
  }

  async setDpaSigned(actor: GateActor, signedAt: Date | null): Promise<void> {
    await this.change(actor, 'dpa_signed_at', (s) => {
      const from = s.dpaSignedAt !== null;
      s.dpaSignedAt = signedAt;
      return { from, to: signedAt !== null };
    });
  }

  private async change(
    actor: GateActor,
    gate: string,
    mutate: (s: GateState) => { from: unknown; to: unknown },
  ): Promise<void> {
    const who = { kind: actor.kind, id: actor.id } as const;
    if (actor.kind !== 'human' || actor.role !== 'admin') {
      await this.audit.append({ actor: who, action: 'compliance.gate.denied', meta: { gate } });
      throw gateErr({ code: 'FORBIDDEN', message: 'zmiana bramki zgodnosci wymaga roli admin' });
    }
    const state = await this.store.load();
    const diff = mutate(state);
    // Audyt najpierw: gdy zapis audytu zawiedzie, stan sie nie zmienia.
    await this.audit.append({
      actor: who,
      action: 'compliance.gate.changed',
      meta: { gate, from: diff.from, to: diff.to },
    });
    await this.store.save(state, actor.id, this.clock.now());
  }
}

export async function assertEmailExecuteAllowed(gates: ComplianceGates): Promise<void> {
  const s = await gates.snapshot();
  const missing: string[] = [];
  if (s.executeAllowed['email-out'] !== true) missing.push('execute_allowed');
  if (s.dpia !== 'approved') missing.push('dpia');
  if (s.dpaSignedAt === null) missing.push('dpa_signed_at');
  if (missing.length > 0) {
    throw gateErr({
      code: 'COMPLIANCE_GATE_CLOSED',
      message: `bramka zgodnosci zamknieta: ${missing.join(', ')}`,
    });
  }
}

export type GateCommand =
  | { kind: 'dpia'; value: DpiaStatus }
  | { kind: 'dpa'; signedAt: Date | null }
  | { kind: 'execute'; channel: ExecuteChannel; value: boolean };

/** Parser komendy CLI: `gate set dpia <pending|approved>`, `gate set dpa <YYYY-MM-DD|none>`, `gate set execute email-out <on|off>`. */
export function parseGateCommand(argv: readonly string[]): GateCommand {
  const [cmd, sub, what, a, b] = argv;
  const bad = (m: string): ActionableError => gateErr({ code: 'VALIDATION_FAILED', message: m });
  if (cmd !== 'gate' || sub !== 'set') throw bad('uzycie: gate set <dpia|dpa|execute> ...');
  if (what === 'dpia') {
    if (a !== 'pending' && a !== 'approved') throw bad('dpia: pending lub approved');
    return { kind: 'dpia', value: a };
  }
  if (what === 'dpa') {
    if (a === 'none') return { kind: 'dpa', signedAt: null };
    if (!a || !/^\d{4}-\d{2}-\d{2}$/.test(a)) throw bad('dpa: data YYYY-MM-DD lub none');
    const d = new Date(`${a}T00:00:00Z`);
    if (Number.isNaN(d.getTime())) throw bad('dpa: niepoprawna data');
    return { kind: 'dpa', signedAt: d };
  }
  if (what === 'execute') {
    if (a !== 'email-out') throw bad('execute: tylko kanal email-out');
    if (b !== 'on' && b !== 'off') throw bad('execute: on lub off');
    return { kind: 'execute', channel: a, value: b === 'on' };
  }
  throw bad('gate set: dpia, dpa lub execute');
}

export async function applyGateCommand(gates: ComplianceGates, actor: GateActor, c: GateCommand): Promise<void> {
  if (c.kind === 'dpia') return gates.setDpia(actor, c.value);
  if (c.kind === 'dpa') return gates.setDpaSigned(actor, c.signedAt);
  return gates.setExecuteAllowed(actor, c.channel, c.value);
}

function gateErr(input: { code: "VALIDATION_FAILED" | "FORBIDDEN" | "COMPLIANCE_GATE_CLOSED"; message: string }): ActionableError {
  return createError({ ...input, correlation_id: randomUUID() });
}
