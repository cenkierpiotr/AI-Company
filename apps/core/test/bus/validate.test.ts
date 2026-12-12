import { describe, expect, it } from 'vitest';
import { IdempotencyGuard, guardPublish, type AuditSink } from '../../src/bus/guard.js';

const env = (kind: 'agent' | 'system' | 'human', over: Record<string, unknown> = {}) => ({
  id: 'urn:uuid:11111111-1111-4111-8111-111111111111',
  actor: { kind, id: 'a1' },
  idempotency_key: 'k1',
  ...over,
});

describe('guardPublish', () => {
  it('odrzuca cmd.* od agenta i zapisuje do audytu', async () => {
    const audit: Array<Record<string, unknown>> = [];
    const sink: AuditSink = async (e) => void audit.push(e);
    const r = await guardPublish('cmd.payments.create', env('agent'), sink);
    expect(r.ok).toBe(false);
    expect(audit).toHaveLength(1);
    expect(audit[0]).toMatchObject({ action: 'bus.publish_rejected', subject: 'cmd.payments.create' });
  });
  it('przepuszcza intent.* od agenta bez audytu', async () => {
    const audit: unknown[] = [];
    const r = await guardPublish('intent.payments.create', env('agent'), async (e) => void audit.push(e));
    expect(r.ok).toBe(true);
    expect(audit).toHaveLength(0);
  });
});

describe('IdempotencyGuard', () => {
  it('przetwarza klucz tylko raz', async () => {
    const g = new IdempotencyGuard();
    let n = 0;
    await g.once('k1', async () => void n++);
    await g.once('k1', async () => void n++);
    await g.once('k2', async () => void n++);
    expect(n).toBe(2);
  });
  it('porazka handlera zwalnia klucz (redelivery ponowi)', async () => {
    const g = new IdempotencyGuard();
    let n = 0;
    await expect(g.once('k', async () => { n++; throw new Error('x'); })).rejects.toThrow();
    await g.once('k', async () => void n++);
    expect(n).toBe(2);
  });
});
