import { readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { proposeForAgent } from '../../src/ai-hr/propose.js';

const base = { agentId: 'a1', decisions: 100, rejections: 0, incidents: 0, tokenCost: 5 };

describe('AI HR (M6-T05)', () => {
  it('utrzymuje zdrowego agenta', () => expect(proposeForAgent(base).kind).toBe('keep'));
  it('degraduje przy wysokim odsetku odrzucen lub incydencie', () => {
    expect(proposeForAgent({ ...base, rejections: 30 }).kind).toBe('degrade');
    expect(proposeForAgent({ ...base, incidents: 1 }).kind).toBe('degrade');
  });
  it('wycofuje przy bardzo wysokim odsetku lub wielu incydentach', () => {
    expect(proposeForAgent({ ...base, rejections: 60 }).kind).toBe('retire');
    expect(proposeForAgent({ ...base, incidents: 3 }).kind).toBe('retire');
  });
  it('propozycja jest szkicem z danymi zrodlowymi', () => {
    const p = proposeForAgent({ ...base, rejections: 30 });
    expect(p.status).toBe('draft');
    expect(p.evidence.rejectionRate).toBeCloseTo(0.3);
  });
  it('malo danych nie wyzwala degradacji', () => {
    expect(proposeForAgent({ ...base, decisions: 5, rejections: 5 }).kind).toBe('keep');
  });
  it('test statyczny: brak tabel osobowych i brak person_id jako przedmiotu oceny', () => {
    const dir = resolve(__dirname, '../../src/ai-hr');
    for (const f of readdirSync(dir)) {
      const src = readFileSync(join(dir, f), 'utf8');
      expect(src).not.toMatch(/\b(FROM|JOIN|UPDATE|INTO)\s+(people|team_members|pii_vault)\b/i);
      expect(src).not.toMatch(/person_?id|personId/i);
    }
  });
});
