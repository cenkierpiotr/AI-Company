import { describe, expect, it } from 'vitest';
import {
  OrgViolation,
  buildManagerTree,
  chainOfCommand,
  validateKindChange,
  validateManagerChange,
  validateUnitParentChange,
  type OrgPerson,
} from '../../src/org/index.js';

const p = (id: string, kind: 'human' | 'agent', managerId: string | null = null): OrgPerson => ({ id, kind, managerId });
const code = (fn: () => void): string | undefined => {
  try {
    fn();
  } catch (e) {
    return e instanceof OrgViolation ? e.code : 'OTHER';
  }
  return undefined;
};

describe('zakaz agenta jako przełożonego człowieka', () => {
  const people = [p('h1', 'human'), p('h2', 'human'), p('a1', 'agent'), p('a2', 'agent')];
  it('człowiek pod agentem odrzucony', () => {
    expect(code(() => validateManagerChange(people, 'h2', 'a1'))).toBe('AGENT_MANAGER_FORBIDDEN');
  });
  it('agent pod człowiekiem i agentem oraz człowiek pod człowiekiem dozwolone', () => {
    expect(code(() => validateManagerChange(people, 'a1', 'h1'))).toBeUndefined();
    expect(code(() => validateManagerChange(people, 'a1', 'a2'))).toBeUndefined();
    expect(code(() => validateManagerChange(people, 'h2', 'h1'))).toBeUndefined();
  });
  it('przełożony człowieka nie może zostać agentem', () => {
    const t = [p('h1', 'human'), p('h2', 'human', 'h1')];
    expect(code(() => validateKindChange(t, 'h1', 'agent'))).toBe('AGENT_MANAGER_FORBIDDEN');
    expect(code(() => validateKindChange(t, 'h2', 'agent'))).toBeUndefined();
  });
});

describe('cykle i dane nieprawidłowe', () => {
  const chain = [p('a', 'human'), p('b', 'human', 'a'), p('c', 'human', 'b')];
  it('cykl w hierarchii przełożonych odrzucony', () => {
    expect(code(() => validateManagerChange(chain, 'a', 'c'))).toBe('MANAGER_CYCLE');
    expect(code(() => validateManagerChange(chain, 'a', 'a'))).toBe('SELF_MANAGER');
    expect(code(() => validateManagerChange(chain, 'a', 'zz'))).toBe('UNKNOWN_PERSON');
    expect(code(() => validateManagerChange(chain, 'c', null))).toBeUndefined();
  });
  it('cykl w drzewie jednostek odrzucony', () => {
    const u = [
      { id: 'u1', parentId: null },
      { id: 'u2', parentId: 'u1' },
    ];
    expect(code(() => validateUnitParentChange(u, 'u1', 'u2'))).toBe('UNIT_CYCLE');
    expect(code(() => validateUnitParentChange(u, 'u1', 'u1'))).toBe('UNIT_CYCLE');
    expect(code(() => validateUnitParentChange(u, 'u2', null))).toBeUndefined();
  });
});

describe('drzewo i łańcuch dowodzenia', () => {
  it('buduje drzewo posortowane po id i pomija węzły z cyklu', () => {
    const t = buildManagerTree([p('r', 'human'), p('b', 'human', 'r'), p('a', 'agent', 'r'), p('x', 'human', 'y'), p('y', 'human', 'x')]);
    expect(t.roots.map((n) => n.id)).toEqual(['r']);
    expect(t.roots[0]!.children.map((n) => n.id)).toEqual(['a', 'b']);
  });
  it('łańcuch dowodzenia od bezpośredniego przełożonego, odporny na cykl', () => {
    const t = [p('a', 'human'), p('b', 'human', 'a'), p('c', 'human', 'b')];
    expect(chainOfCommand(t, 'c')).toEqual(['b', 'a']);
    expect(chainOfCommand([p('x', 'human', 'y'), p('y', 'human', 'x')], 'x')).toEqual(['y']);
  });
});
