import { describe, expect, it } from 'vitest';
import { ProcessDslSchema, normalizeSteps, validateDag, type ProcessStep } from '../src/process-dsl.js';

const task = (id: string, needs?: string[]): ProcessStep => ({ kind: 'assign_task', id, task_type: 't', agent: 'a', ...(needs ? { needs } : {}) }) as ProcessStep;

describe('DSL procesu v2: walidacja DAG', () => {
  it('akceptuje diament (rownolegle galezie i join)', () => {
    expect(validateDag([task('a'), task('b', ['a']), task('c', ['a']), task('d', ['b', 'c'])])).toEqual([]);
  });
  it('wykrywa cykl', () => {
    expect(validateDag([task('a', ['b']), task('b', ['a'])]).join()).toMatch(/cykl/);
  });
  it('wykrywa brakujaca zaleznosc, duplikat i petle wlasna', () => {
    expect(validateDag([task('a', ['zz'])]).join()).toMatch(/nieistniejacego/);
    expect(validateDag([task('a'), task('a')]).join()).toMatch(/duplikat/);
    expect(validateDag([task('a', ['a'])]).join()).toMatch(/samego siebie/);
  });
  it('branch: cel musi zalezec od branch; kompensacja tylko dla assign_task/call_domain', () => {
    const br = { kind: 'branch', id: 'br', condition: { field: 'context.x', op: 'exists' }, on_true: ['a'], on_false: [] } as ProcessStep;
    expect(validateDag([br, task('a', [])]).join()).toMatch(/musi miec br w needs/);
    expect(validateDag([br, task('a', ['br'])])).toEqual([]);
    const appr = { kind: 'approval', id: 'ap', compensate: { kind: 'assign_task', agent: 'a', task_type: 'x' } } as ProcessStep;
    expect(validateDag([appr]).join()).toMatch(/kompensacji/);
  });
  it('bez needs kroki tworza lancuch (zgodnosc wsteczna)', () => {
    const n = normalizeSteps([{ kind: 'assign_task', task_type: 'x' }, { kind: 'approval' }, { kind: 'assign_task', task_type: 'y' }] as ProcessStep[]);
    expect(n.map((s) => [s.id, s.needs])).toEqual([['s1', []], ['s2', ['s1']], ['s3', ['s2']]]);
  });
  it('schemat odrzuca cykl i call_domain w trybie innym niz draft', () => {
    const base = { trigger: { event_type: 'evt.x.y' } };
    expect(ProcessDslSchema.safeParse({ ...base, steps: [task('a', ['b']), task('b', ['a'])] }).success).toBe(false);
    expect(ProcessDslSchema.safeParse({ ...base, steps: [{ kind: 'call_domain', id: 'c', domain: 'billing', action: 'draft_invoice', mode: 'execute' }] }).success).toBe(false);
  });
});
