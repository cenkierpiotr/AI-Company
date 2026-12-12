import { describe, expect, it } from 'vitest';
import { classifyTaintSource, deriveTaint, type TaintLevel } from '../src/taint.js';

describe('deriveTaint', () => {
  const cases: Array<[TaintLevel[], TaintLevel]> = [
    [['trusted'], 'trusted'],
    [['internal'], 'internal'],
    [['untrusted'], 'untrusted'],
    [['trusted', 'trusted'], 'trusted'],
    [['trusted', 'internal'], 'internal'],
    [['internal', 'trusted'], 'internal'],
    [['trusted', 'untrusted'], 'untrusted'],
    [['untrusted', 'trusted', 'internal'], 'untrusted'],
    [['internal', 'internal'], 'internal'],
    [[], 'untrusted'],
  ];
  it.each(cases)('deriveTaint(%j) = %s', (inputs, expected) => {
    expect(deriveTaint(inputs)).toBe(expected);
  });
});

describe('classifyTaintSource', () => {
  it.each([
    ['human:alice', 'trusted'],
    ['system:scheduler', 'internal'],
    ['agent:cfo:expense-watcher', 'internal'],
    ['evt.invoice.received', 'untrusted'],
    ['webhook:stripe', 'untrusted'],
    ['', 'untrusted'],
  ] as const)('%s -> %s', (src, level) => {
    expect(classifyTaintSource(src)).toBe(level);
  });
});
