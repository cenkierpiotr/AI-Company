import type { PolicyRow, PolicyReader, PolicyScope } from '../../src/policy/store.js';
import type { PolicyWrite, PolicyWriter } from '../../src/policy/admin-set.js';
import type { PolicyDegrader } from '../../src/policy/degrade.js';

const key = (scope: PolicyScope, targetId: string | null): string => `${scope}:${targetId ?? ''}`;

// Wspólny stan dla czytnika, zapisującego i degradera (jak jedna tabela policies).
export class FakePolicies implements PolicyReader, PolicyWriter, PolicyDegrader {
  readonly rows = new Map<string, PolicyRow>();
  writes = 0;
  lowers = 0;
  private seq = 0;

  seed(scope: PolicyScope, targetId: string | null, max: number, effective: number): void {
    this.rows.set(key(scope, targetId), {
      id: `00000000-0000-4000-8000-${String(++this.seq).padStart(12, '0')}`,
      scope, targetId, maxAutonomy: max, effectiveAutonomy: effective,
      setBy: null, setAt: new Date(0), reason: 'seed',
    });
  }
  async get(scope: PolicyScope, targetId: string | null): Promise<PolicyRow | null> {
    return this.rows.get(key(scope, targetId)) ?? null;
  }
  async writeEffective(w: PolicyWrite): Promise<PolicyRow> {
    this.writes += 1;
    const prev = this.rows.get(key(w.scope, w.targetId));
    const row: PolicyRow = {
      id: prev?.id ?? `00000000-0000-4000-8000-${String(++this.seq).padStart(12, '0')}`,
      scope: w.scope, targetId: w.targetId, maxAutonomy: w.maxAutonomy, effectiveAutonomy: w.effectiveAutonomy,
      setBy: w.setBy, setAt: new Date(0), reason: w.reason,
    };
    this.rows.set(key(w.scope, w.targetId), row);
    return row;
  }
  async lowerEffective(scope: PolicyScope, targetId: string | null, level: number, reason: string) {
    this.lowers += 1;
    const prev = this.rows.get(key(scope, targetId));
    if (!prev || prev.effectiveAutonomy <= level) return null;
    this.rows.set(key(scope, targetId), { ...prev, effectiveAutonomy: level, reason });
    return { previous: prev.effectiveAutonomy, current: level };
  }
}
