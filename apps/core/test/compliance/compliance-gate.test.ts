import { describe, expect, it } from 'vitest';
import { FakeClock } from '@acos/testing';
import { assertMode, ModeViolationError } from '@acos/connector-sdk';
import { FakeAuditSink } from '../../src/safety/fake-audit-sink.js';
import {
  ComplianceGates,
  InMemoryGateStore,
  assertEmailExecuteAllowed,
  parseGateCommand,
  type GateActor,
} from '../../src/compliance/gates.js';

const admin: GateActor = { kind: 'human', id: 'u-admin', role: 'admin' };
const viewer: GateActor = { kind: 'human', id: 'u-view', role: 'viewer' };
const agent: GateActor = { kind: 'agent', id: 'a-1' };

function setup() {
  const audit = new FakeAuditSink();
  const store = new InMemoryGateStore();
  const clock = new FakeClock(new Date('2026-12-02T10:00:00Z'));
  return { audit, store, gates: new ComplianceGates(store, audit, clock) };
}

async function openAll(gates: ComplianceGates) {
  await gates.setExecuteAllowed(admin, 'email-out', true);
  await gates.setDpia(admin, 'approved');
  await gates.setDpaSigned(admin, new Date('2026-12-01T00:00:00Z'));
}

describe('M4-T01 compliance gates', () => {
  it('domyslnie wszystko zamkniete: execute email odrzucony kodem COMPLIANCE_GATE_CLOSED', async () => {
    const { gates } = setup();
    await expect(assertEmailExecuteAllowed(gates)).rejects.toMatchObject({ code: 'COMPLIANCE_GATE_CLOSED' });
    expect(await gates.executeAllowed('email-out')).toBe(false);
  });

  it('dpia pending lub brak dpa_signed_at blokuje nawet przy execute_allowed', async () => {
    const { gates } = setup();
    await gates.setExecuteAllowed(admin, 'email-out', true);
    await expect(assertEmailExecuteAllowed(gates)).rejects.toMatchObject({ code: 'COMPLIANCE_GATE_CLOSED' });
    await gates.setDpia(admin, 'approved');
    await expect(assertEmailExecuteAllowed(gates)).rejects.toMatchObject({ code: 'COMPLIANCE_GATE_CLOSED' });
    await gates.setDpaSigned(admin, new Date('2026-12-01T00:00:00Z'));
    await expect(assertEmailExecuteAllowed(gates)).resolves.toBeUndefined();
  });

  it('wycofanie dpia na pending ponownie zamyka bramke', async () => {
    const { gates } = setup();
    await openAll(gates);
    await gates.setDpia(admin, 'pending');
    await expect(assertEmailExecuteAllowed(gates)).rejects.toMatchObject({ code: 'COMPLIANCE_GATE_CLOSED' });
  });

  it('zmiana flagi tylko admin; agent i inne role dostaja odmowe, bez zmiany stanu', async () => {
    const { gates, audit } = setup();
    await expect(gates.setExecuteAllowed(agent, 'email-out', true)).rejects.toMatchObject({ code: 'FORBIDDEN' });
    await expect(gates.setExecuteAllowed(viewer, 'email-out', true)).rejects.toMatchObject({ code: 'FORBIDDEN' });
    await expect(gates.setDpia(agent, 'approved')).rejects.toMatchObject({ code: 'FORBIDDEN' });
    expect(await gates.executeAllowed('email-out')).toBe(false);
    expect(audit.entries.filter((e) => e.action === 'compliance.gate.changed')).toHaveLength(0);
    expect(audit.entries.some((e) => e.action === 'compliance.gate.denied')).toBe(true);
  });

  it('kazda zmiana trafia do audytu (aktor, nazwa, stara i nowa wartosc)', async () => {
    const { gates, audit } = setup();
    await gates.setExecuteAllowed(admin, 'email-out', true);
    const e = audit.entries.find((x) => x.action === 'compliance.gate.changed');
    expect(e?.actor).toEqual({ kind: 'human', id: 'u-admin' });
    expect(e?.meta).toMatchObject({ gate: 'execute_allowed.email-out', from: false, to: true });
  });

  it('wpis audytu jest warunkiem zmiany: blad audytu zostawia stary stan', async () => {
    const store = new InMemoryGateStore();
    const failing = {
      append: async () => {
        throw new Error('audit down');
      },
    };
    const gates = new ComplianceGates(store, failing, new FakeClock(new Date('2026-12-02T10:00:00Z')));
    await expect(gates.setExecuteAllowed(admin, 'email-out', true)).rejects.toThrow();
    expect(await gates.executeAllowed('email-out')).toBe(false);
  });

  it('execute dotyczy tylko email-out', async () => {
    const { gates } = setup();
    await expect(gates.setExecuteAllowed(admin, 'sms-out' as never, true)).rejects.toMatchObject({
      code: 'VALIDATION_FAILED',
    });
  });

  it('integracja z assertMode: ModeGates.executeAllowed z bramki', async () => {
    const { gates } = setup();
    expect(() => assertMode('out', 'execute', { executeAllowed: false })).toThrow(ModeViolationError);
    await openAll(gates);
    const allowed = await gates.modeGates();
    expect(() => assertMode('out', 'execute', allowed)).not.toThrow();
  });

  it('CLI gate set: parser komend', () => {
    expect(parseGateCommand(['gate', 'set', 'dpia', 'approved'])).toEqual({ kind: 'dpia', value: 'approved' });
    expect(parseGateCommand(['gate', 'set', 'execute', 'email-out', 'on'])).toEqual({
      kind: 'execute',
      channel: 'email-out',
      value: true,
    });
    expect(parseGateCommand(['gate', 'set', 'dpa', '2026-12-01'])).toEqual({
      kind: 'dpa',
      signedAt: new Date('2026-12-01T00:00:00Z'),
    });
    expect(() => parseGateCommand(['gate', 'set', 'dpia', 'maybe'])).toThrow();
    expect(() => parseGateCommand(['gate', 'nope'])).toThrow();
  });
});
