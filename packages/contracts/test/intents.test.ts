import { describe, expect, it } from 'vitest';
import {
  IntentTypeSchema,
  KNOWN_INTENT_TYPES,
  M0_MAX_AUTONOMY,
  assertM0Autonomy,
  intentToCmdSubject,
  isKnownIntent,
  resolveEffectiveAutonomy,
} from '../src/intents.js';
import { parseSubject } from '../src/subjects.js';

describe('typ intencji', () => {
  it('akceptuje intent.<domena>.<akcja>', () => {
    expect(IntentTypeSchema.safeParse('intent.email.draft_reply').success).toBe(true);
  });

  it.each(['cmd.email.draft_reply', 'evt.email.sent', 'intent.email', 'intent.Email.x', 'intent.email.a.b', ''])(
    'odrzuca %j',
    (t) => {
      expect(IntentTypeSchema.safeParse(t).success).toBe(false);
    },
  );

  it('rejestr znanych intencji jest niepusty i zawiera wyłącznie poprawne typy', () => {
    expect(KNOWN_INTENT_TYPES.length).toBeGreaterThan(0);
    for (const t of KNOWN_INTENT_TYPES) {
      expect(IntentTypeSchema.safeParse(t).success).toBe(true);
      expect(isKnownIntent(t)).toBe(true);
    }
    expect(isKnownIntent('intent.nieznana.akcja')).toBe(false);
  });

  it('intencja mapuje się na temat cmd.* o tej samej domenie i akcji', () => {
    expect(intentToCmdSubject('intent.email.draft_reply')).toBe('cmd.email.draft_reply');
    expect(parseSubject(intentToCmdSubject('intent.email.draft_reply'))?.kind).toBe('cmd');
  });
});

describe('autonomia w M0', () => {
  it('sufit M0 to L1', () => {
    expect(M0_MAX_AUTONOMY).toBe(1);
  });

  it('efektywna autonomia = min(manifest, instancja) i w M0 zawsze 1', () => {
    expect(resolveEffectiveAutonomy(1, 1)).toBe(1);
    expect(resolveEffectiveAutonomy(2, 1)).toBe(1);
    expect(resolveEffectiveAutonomy(4, 1)).toBe(1);
  });

  it('podniesienie ustawienia instancji ponad L1 jest odrzucane walidacją', () => {
    expect(() => resolveEffectiveAutonomy(1, 2)).toThrow(/L1/);
    expect(() => resolveEffectiveAutonomy(4, 4)).toThrow(/L1/);
    expect(() => assertM0Autonomy(2)).toThrow(/L1/);
    expect(() => assertM0Autonomy(1)).not.toThrow();
  });

  it.each([0, 5, 1.5, Number.NaN, -1])('niepoprawny poziom %s jest odrzucany', (v) => {
    expect(() => resolveEffectiveAutonomy(v, 1)).toThrow();
    expect(() => resolveEffectiveAutonomy(1, v)).toThrow();
  });
});
