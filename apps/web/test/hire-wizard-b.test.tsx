import { describe, expect, it } from 'vitest';
import { permissionSentences, autonomyLabel } from '../src/ui/HireWizard';

describe('HireWizard pomocnicze', () => {
  it('uprawnienia jako zdania Może / Nie może', () => {
    const p = permissionSentences(['mail']);
    expect(p.can[0]).toContain('mail');
    expect(p.cannot.length).toBeGreaterThan(0);
    expect(permissionSentences([]).can).toHaveLength(1);
  });
  it('autonomia po polsku', () => {
    expect(autonomyLabel('L1')).toContain('pyta');
    expect(autonomyLabel('X9')).toBe('X9');
  });
});
