import { describe, expect, it } from 'vitest';
import { NotifyAlertSink } from '../../src/internal-comm/index.js';
import type { Notification } from '../../src/notify/policy.js';

const alert = { code: 'depth_exceeded', threadId: 'thread-1', correlationId: 'c-1', incidentId: 'inc-1' };

function make(recipients: string[], failFor: string[] = []) {
  const sent: Array<{ to: string; n: Notification }> = [];
  const logs: string[] = [];
  const sink = new NotifyAlertSink({
    notifier: {
      notify: async (to, n) => {
        if (failFor.includes(to)) throw new Error('boom');
        sent.push({ to, n });
        return { action: 'deliver_now' };
      },
    },
    recipients: async () => recipients,
    log: (m) => logs.push(m),
  });
  return { sink, sent, logs };
}

describe('NotifyAlertSink', () => {
  it('wysyla alarm incydentu do kazdego odbiorcy (tylko referencja, bez tresci)', async () => {
    const { sink, sent } = make(['p1', 'p2']);
    await sink.notify(alert);
    expect(sent.map((s) => s.to)).toEqual(['p1', 'p2']);
    expect(sent[0]?.n).toEqual({ kind: 'incident', channel: 'alarm', ref: 'internal-comm:thread:thread-1:incident:inc-1' });
  });
  it('zawsze loguje, takze gdy brak odbiorcow', async () => {
    const { sink, sent, logs } = make([]);
    await sink.notify(alert);
    expect(sent).toHaveLength(0);
    expect(logs[0]).toContain('thread-1');
    expect(logs.join(' ')).toContain('brak odbiorcow');
  });
  it('blad dostarczenia jednemu odbiorcy nie blokuje pozostalych ani nie rzuca', async () => {
    const { sink, sent, logs } = make(['p1', 'p2'], ['p1']);
    await expect(sink.notify(alert)).resolves.toBeUndefined();
    expect(sent.map((s) => s.to)).toEqual(['p2']);
    expect(logs.some((l) => l.includes('p1'))).toBe(true);
  });
});
