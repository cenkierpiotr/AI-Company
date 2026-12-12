import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { HireWizard } from '../src/ui/HireWizard';
import { TOAST_MS, ToastProvider } from '../src/ui/Toast';
import { isCurrent, tabbarItems } from '../src/ui/Shell';
import { OfficeEmpty, OfficeMap } from '../src/ui/OfficeMap';
import { SystemBarView, type SystemState } from '../src/system/SystemBar';
import { filterEnabled, readDisabledModules } from '../src/ui/disabled-modules';
import { filterCandidates } from '../src/components/TeamAdminForms';
import { SettingsNav } from '../src/components/SettingsNav';

describe('QS-18 testy B2', () => {
  it('HireWizard: stan początkowy to szkielet ładowania', () => {
    const h = renderToStaticMarkup(<ToastProvider><HireWizard /></ToastProvider>);
    expect(h).not.toContain('hire-success');
    expect(h).not.toContain('Gotowe');
  });
  it('Toast: błędy widoczne dłużej niż sukcesy', () => {
    expect(TOAST_MS.danger).toBeGreaterThan(TOAST_MS.ok);
    expect(renderToStaticMarkup(<ToastProvider><p>x</p></ToastProvider>)).toContain('x');
  });
  it('ShellNav: isCurrent i tabbarItems', () => {
    expect(isCurrent('/biuro/a', '/biuro')).toBe(true);
    expect(isCurrent('/biurko', '/biuro')).toBe(false);
    const items = ['/', '/a', '/b', '/c', '/d', '/ustawienia'].map((href) => ({ href }));
    const t = tabbarItems(items);
    expect(t).toHaveLength(4);
    expect(t.some((i) => i.href === '/ustawienia')).toBe(false);
  });
  it('OfficeMap: pusty stan i brak błędu', () => {
    expect(renderToStaticMarkup(<OfficeMap agents={[]} drafts={[]} />).length).toBeGreaterThan(0);
    expect(renderToStaticMarkup(<OfficeEmpty />).length).toBeGreaterThan(0);
  });
  it('SystemBarView renderuje bez wyjątku', () => {
    const state = { kill_switch: { active: [] }, llm: { daily_limit_per_agent: 10, usage_today: [] }, breakers: [], outbox: { pending: 0, dead: 0 }, night_mode: { enabled: false, start: null, end: null, tz: null, active: false } } as unknown as SystemState;
    expect(renderToStaticMarkup(<SystemBarView state={state} isAdmin={false} />).length).toBeGreaterThan(0);
  });
  it('UX-19: filterEnabled ukrywa wyłączone moduły', () => {
    const items = [{ href: '/a' }, { href: '/b' }];
    expect(filterEnabled(items, ['/b'])).toEqual([{ href: '/a' }]);
    expect(readDisabledModules()).toEqual([]);
  });
  it('UX-18: filterCandidates szuka po imieniu, limit wyników', () => {
    const all = Array.from({ length: 20 }, (_, i) => ({ name: `Anna ${i}` })).concat([{ name: 'Marek' }]);
    expect(filterCandidates(all, 'mar')).toEqual([{ name: 'Marek' }]);
    expect(filterCandidates(all, 'anna')).toHaveLength(8);
  });
  it('UX-22: SettingsNav ma sekcje', () => {
    const h = renderToStaticMarkup(<SettingsNav />);
    expect(h).toContain('Integracje');
    expect(h).toContain('Oznaczenie AI');
  });
});
