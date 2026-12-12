import { describe, expect, it } from 'vitest';
import { subjectIdFor } from '../src/repos/subject-registry.js';

describe('subjectIdFor', () => {
  it('jest deterministyczne i ma kształt UUID v5', () => {
    const a = subjectIdFor('people', '3f1c2b9a-0000-4000-8000-000000000001');
    expect(a).toBe(subjectIdFor('people', '3f1c2b9a-0000-4000-8000-000000000001'));
    expect(a).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-5[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  });
  it('różne przestrzenie lub identyfikatory dają różne podmioty', () => {
    expect(subjectIdFor('people', 'x')).not.toBe(subjectIdFor('contacts', 'x'));
    expect(subjectIdFor('people', 'x')).not.toBe(subjectIdFor('people', 'y'));
  });
  it('odrzuca pustą przestrzeń lub identyfikator oraz przestrzeń z separatorem', () => {
    expect(() => subjectIdFor('', 'x')).toThrow(expect.objectContaining({ code: 'INVALID_INPUT' }));
    expect(() => subjectIdFor('people', '')).toThrow(expect.objectContaining({ code: 'INVALID_INPUT' }));
    expect(() => subjectIdFor('a:b', 'x')).toThrow(expect.objectContaining({ code: 'INVALID_INPUT' }));
  });
});
