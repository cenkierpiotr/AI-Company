import { createElement } from 'react';
import { renderToString } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { ApiRequestError } from '../src/api/client';
import { approveLabel, humanTitle, sourceRows, summaryLine, timeAgo } from '../src/inbox/summary';
import { groupModules } from '../src/ui/more-groups';
import { isCurrent, tabbarItems } from '../src/ui/Shell';
import { xpText } from '../src/ui/LevelChip';
import { TOAST_MS } from '../src/ui/Toast';
import { REASON_CHIPS, SystemBarView, classifyLoadError, nextDelay, nightLabel, type SystemState } from '../src/system/SystemBar';

const NOW = Date.parse('2026-12-09T12:00:00Z');
const PAY = { recipient: 'ACME Sp. z o.o.', amount: 1250.5, currency: 'PLN' };

describe('inbox summary', () => {
  it('timeAgo po polsku', () => {
    expect(timeAgo(undefined, NOW)).toBe('');
    expect(timeAgo('2026-12-09T11:59:40Z', NOW)).toBe('przed chwilą');
    expect(timeAgo('2026-12-09T11:30:00Z', NOW)).toBe('30 min temu');
    expect(timeAgo('2026-12-09T03:00:00Z', NOW)).toBe('9 godz. temu');
    expect(timeAgo('2026-12-08T12:00:00Z', NOW)).toBe('wczoraj');
    expect(timeAgo('2026-12-06T12:00:00Z', NOW)).toBe('3 dni temu');
  });
  it('platnosc: tytul i przycisk z odbiorca i kwota', () => {
    expect(summaryLine('intent.payment.transfer', PAY)).toContain('ACME');
    expect(humanTitle('intent.payment.transfer', PAY)).toMatch(/^Zapłać ACME/);
    expect(approveLabel('intent.payment.transfer', PAY)).toMatch(/^Zatwierdź .*PLN/);
    expect(approveLabel('intent.email.send', {})).toBe('Zatwierdź');
  });
  it('sourceRows daje czytelne etykiety', () => {
    const labels = sourceRows(PAY).map((r) => r.label);
    expect(labels).toContain('Odbiorca');
    expect(labels).toContain('Kwota');
  });
});

describe('Shell i szuflada Wiecej', () => {
  it('isCurrent', () => {
    expect(isCurrent('/', '/')).toBe(true);
    expect(isCurrent('/inbox/x', '/inbox')).toBe(true);
    expect(isCurrent('/inboxer', '/inbox')).toBe(false);
  });
  it('tabbarItems pomija Ustawienia i ma max 4', () => {
    const items = ['/', '/ustawienia', '/inbox', '/biuro', '/raporty', '/x'].map((href) => ({ href }));
    const out = tabbarItems(items);
    expect(out).toHaveLength(4);
    expect(out.some((i) => i.href === '/ustawienia')).toBe(false);
  });
  it('groupModules grupuje i filtruje', () => {
    const links = [{ href: '/isms', label: 'ISMS' }, { href: '/zzz', label: 'Dział: Coś' }, { href: '/nic', label: 'Nic' }];
    const g = groupModules(links);
    expect(g.at(-1)?.name).toBe('Inne');
    expect(g.find((x) => x.name === 'Dział')?.items[0]?.label).toBe('Coś');
    expect(groupModules(links, 'isms').flatMap((x) => x.items)).toHaveLength(1);
  });
});

describe('XP i toasty', () => {
  it('xpText', () => {
    expect(xpText(3195, 3200)).toBe('3195 / 3200 XP');
    expect(xpText(9000, null)).toContain('maks.');
  });
  it('toast: bledy dluzej niz sukcesy (WCAG 2.2.1)', () => {
    expect(TOAST_MS.danger).toBeGreaterThan(TOAST_MS.ok);
    expect(TOAST_MS.ok).toBeGreaterThanOrEqual(5000);
  });
});

const STATE = (over: Partial<SystemState> = {}): SystemState => ({
  outbox: { pending: 0, dead: 0 }, kill_switch: { active: [] },
  night_mode: { enabled: false, start: null, end: null, tz: null, active: false },
  llm: { daily_limit_per_agent: 100, usage_today: [] }, breakers: [], ...over,
});

describe('SystemBar', () => {
  it('klasyfikuje bledy: tylko 401 to brak logowania', () => {
    expect(classifyLoadError(new ApiRequestError({ status: 401, code: 'x', message: 'm' } as never))).toBe('unauthorized');
    expect(classifyLoadError(new ApiRequestError({ status: 500, code: 'x', message: 'm' } as never))).toBe('error');
    expect(classifyLoadError(new Error('net'))).toBe('error');
  });
  it('backoff rosnacy i ograniczony', () => {
    expect(nextDelay(0)).toBe(10_000);
    expect(nextDelay(2)).toBe(40_000);
    expect(nextDelay(10)).toBe(60_000);
  });
  it('nightLabel', () => {
    expect(nightLabel(STATE().night_mode)).toBe('Cisza nocna: wyłączona');
    expect(nightLabel({ enabled: true, start: '19:00', end: '07:00', tz: null, active: true })).toContain('trwa teraz (19:00-07:00)');
  });
  it('widok: jezyk wlasciciela, bez kill-switch', () => {
    const ok = renderToString(createElement(SystemBarView, { state: STATE(), isAdmin: true }));
    expect(ok).toContain('Agenci pracują');
    expect(ok).not.toMatch(/kill-switch/i);
    const bad = renderToString(createElement(SystemBarView, { state: STATE({ kill_switch: { active: [{ scope: 'all', target_id: null }] } }), isAdmin: false }));
    expect(bad).toContain('Agenci zatrzymani');
    expect(REASON_CHIPS.length).toBeGreaterThan(1);
  });
});
