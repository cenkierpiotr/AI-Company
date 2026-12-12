import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { safeJson, smartCell, PageHeader } from '../src/ui/ModuleFrame';

describe('ModuleFrame B', () => {
  it('safeJson ukrywa klucze wrażliwe i skraca', () => {
    const t = safeJson({ token: 'abc', a: 'x'.repeat(300), payload_hash: 'z' });
    expect(t).not.toContain('abc');
    expect(t).toContain('[ukryte]');
    expect(t.length).toBeLessThan(260);
  });
  it('aktor audytu: skrócone id i Agent AI', () => {
    const html = renderToStaticMarkup(<>{smartCell({ actor: '0123abcd-0000-4000-8000-000000000000' }, 'actor')}</>);
    expect(html).toContain('Agent AI 0123abcd');
  });
  it('nagłówek: Odpowiada', () => {
    const html = renderToStaticMarkup(<PageHeader title="T" owner={{ id: 'x1', name: 'Anna' }} draft />);
    expect(html).toContain('Odpowiada:');
    expect(html).toContain('Tylko podgląd');
  });
});

import { dateLong } from '../src/dashboard/ReportView';
describe('Raport', () => {
  it('data po polsku', () => {
    expect(dateLong('2026-12-09')).toBe('środa, 9 grudnia');
  });
});

import { SoundToggle } from '../src/ui/SoundToggle';
describe('Ustawienia', () => {
  it('przełącznik dźwięków jest domyślnie wyłączony', () => {
    const h = renderToStaticMarkup(<SoundToggle />);
    expect(h).toContain('Dźwięki');
    expect(h).not.toContain('checked=""');
  });
});
