import { describe, expect, it } from 'vitest';
import {
  AUDIT_SUBJECT,
  DLQ_GUARDRAILS,
  EVT_APPROVAL_DECIDED,
  EVT_TASK_STEP,
  SUBJECT_PATTERN,
  cmdSubject,
  evtSubject,
  intentSubject,
  parseSubject,
  checkPublishAllowed,
} from '../src/subjects.js';

describe('budowanie tematow', () => {
  it('buduje evt, cmd, intent wg konwencji', () => {
    expect(evtSubject('finance', 'invoice_received')).toBe('evt.finance.invoice_received');
    expect(cmdSubject('ledger', 'book_entry')).toBe('cmd.ledger.book_entry');
    expect(intentSubject('payments', 'create')).toBe('intent.payments.create');
  });
  it('stale tematy', () => {
    expect(AUDIT_SUBJECT).toBe('audit');
    expect(DLQ_GUARDRAILS).toBe('dlq.guardrails');
    expect(EVT_TASK_STEP).toBe('evt.task.step');
    expect(EVT_APPROVAL_DECIDED).toBe('evt.approval.decided');
  });
  it.each(['', 'a.b', 'A', 'a b', 'a.b>', 'a*', '.x', 'x.', 'a..b'])('odrzuca niepoprawny segment %j', (seg) => {
    expect(() => evtSubject('finance', seg)).toThrow();
    expect(() => intentSubject(seg, 'x')).toThrow();
  });
  it('wynik zawsze pasuje do SUBJECT_PATTERN', () => {
    expect(SUBJECT_PATTERN.test(cmdSubject('a_b', 'c1'))).toBe(true);
    expect(SUBJECT_PATTERN.test('cmd.payments')).toBe(false);
    expect(SUBJECT_PATTERN.test('evt.finance.x.y')).toBe(false);
    expect(SUBJECT_PATTERN.test('foo.bar.baz')).toBe(false);
    expect(SUBJECT_PATTERN.test('evt.task.step')).toBe(true);
    expect(SUBJECT_PATTERN.test('audit')).toBe(true);
    expect(SUBJECT_PATTERN.test('dlq.guardrails')).toBe(true);
  });
});

describe('parseSubject', () => {
  it('rozpoznaje klasy', () => {
    expect(parseSubject('cmd.payments.create')).toEqual({ kind: 'cmd', scope: 'payments', name: 'create' });
    expect(parseSubject('audit')).toEqual({ kind: 'audit' });
    expect(parseSubject('dlq.guardrails')).toEqual({ kind: 'dlq', scope: 'guardrails' });
    expect(parseSubject('zly.temat')).toBeUndefined();
  });
});

describe('checkPublishAllowed (egzekucja M0 w core)', () => {
  it('agent moze publikowac intent.* i evt.task.step', () => {
    expect(checkPublishAllowed('agent', 'intent.payments.create').ok).toBe(true);
    expect(checkPublishAllowed('agent', EVT_TASK_STEP).ok).toBe(true);
  });
  it('agent nie moze cmd.*, evt.* (poza task.step), audit, dlq', () => {
    for (const s of ['cmd.payments.create', 'evt.finance.invoice_received', EVT_APPROVAL_DECIDED, 'audit', 'dlq.guardrails']) {
      const r = checkPublishAllowed('agent', s);
      expect(r.ok).toBe(false);
    }
  });
  it('agent nie moze publikowac na temat spoza konwencji', () => {
    expect(checkPublishAllowed('agent', 'x.y.z').ok).toBe(false);
  });
  it('system (policy-engine) moze cmd.*, ale nie intent.*', () => {
    expect(checkPublishAllowed('system', 'cmd.payments.create').ok).toBe(true);
    expect(checkPublishAllowed('system', 'evt.finance.x').ok).toBe(true);
    expect(checkPublishAllowed('system', 'intent.payments.create').ok).toBe(false);
  });
  it('czlowiek nie publikuje bezposrednio cmd.*', () => {
    expect(checkPublishAllowed('human', 'cmd.payments.create').ok).toBe(false);
    expect(checkPublishAllowed('human', 'evt.approval.decided').ok).toBe(true);
  });
  it('odrzucenie ma powod', () => {
    const r = checkPublishAllowed('agent', 'cmd.payments.create');
    expect(r.ok === false && r.reason.length > 0).toBe(true);
  });
});
