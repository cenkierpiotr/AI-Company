import { describe, expect, it } from 'vitest';
import manifest from '../app/manifest.js';

describe('manifest PWA', () => {
  const m = manifest();
  it('jest instalowalny na telefonie: standalone, start w inboxie, polskie nazwy', () => {
    expect(m.display).toBe('standalone');
    expect(m.start_url).toBe('/inbox');
    expect(m.lang).toBe('pl');
    expect(m.name).toBeTruthy();
    expect(m.short_name!.length).toBeLessThanOrEqual(12);
  });
  it('ma ikony 192 i 512 z maskable', () => {
    const sizes = (m.icons ?? []).map((i) => i.sizes);
    expect(sizes).toEqual(expect.arrayContaining(['192x192', '512x512']));
    expect((m.icons ?? []).some((i) => i.purpose === 'maskable')).toBe(true);
  });
});
