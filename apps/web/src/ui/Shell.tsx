'use client';

import { usePathname } from 'next/navigation';
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { apiFetch } from '../api/client';
import { groupModules } from './more-groups';
import { filterEnabled, readDisabledModules } from './disabled-modules';
import { PRIMARY } from './primary';
import { XP_EVENT, type XpEventDetail } from './xp-events';

export interface ShellLink { href: string; label: string }

const MORE_ICO = 'M4 6h16M4 12h16M4 18h16';

function Ico({ d }: { d: string }) {
  return (
    <svg className="shell-ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">
      <path d={d} />
    </svg>
  );
}

export function isCurrent(path: string, href: string): boolean {
  return href === '/' ? path === '/' : path === href || path.startsWith(`${href}/`);
}

/** Pozycje dolnego paska: cztery glowne bez Ustawien (te sa w szufladzie "Wiecej"). */
export function tabbarItems<T extends { href: string }>(items: readonly T[]): T[] {
  return items.filter((i) => i.href !== '/ustawienia').slice(0, 4);
}

/** Liczba oczekujacych decyzji; odswiezana po kazdej decyzji (zdarzenie XP). Bez dostepu: brak odznaki. */
export function usePendingCount(enabled: boolean): number | undefined {
  const [n, setN] = useState<number | undefined>();
  const load = useCallback(() => {
    apiFetch<{ items: unknown[] }>('/api/v1/inbox?status=pending')
      .then((r) => setN(r.items.length))
      .catch(() => undefined);
  }, []);
  useEffect(() => {
    if (!enabled) return;
    load();
    const onXp = (ev: Event) => {
      const d = (ev as CustomEvent<XpEventDetail>).detail;
      setN((c) => (c === undefined ? c : Math.max(0, c - Math.sign(d.delta))));
    };
    const t = setInterval(() => !document.hidden && load(), 60_000);
    window.addEventListener(XP_EVENT, onXp);
    return () => {
      clearInterval(t);
      window.removeEventListener(XP_EVENT, onXp);
    };
  }, [enabled, load]);
  return n;
}

function Badge({ n }: { n: number | undefined }) {
  if (!n) return null;
  return (
    <>
      <span className="shell-badge" aria-hidden="true">{n > 99 ? '99+' : n}</span>
      <span className="sr-only"> ({n} oczekujących)</span>
    </>
  );
}

function MoreDrawer({ open, onClose, more, settings, logout, path }: { open: boolean; onClose: () => void; more: readonly ShellLink[]; settings: boolean; logout: ReactNode; path: string }) {
  const ref = useRef<HTMLDivElement>(null);
  const [q, setQ] = useState('');
  useEffect(() => {
    if (!open) return;
    const prev = document.activeElement as HTMLElement | null;
    const root = ref.current;
    root?.querySelector<HTMLElement>('input')?.focus();
    const main = document.querySelectorAll<HTMLElement>('.shell-main, .shell-tabbar');
    main.forEach((el) => el.setAttribute('inert', ''));
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onClose();
        return;
      }
      if (e.key !== 'Tab' || !root) return;
      const f = [...root.querySelectorAll<HTMLElement>('a[href], button, input')].filter((x) => !x.hasAttribute('disabled'));
      const first = f[0];
      const last = f[f.length - 1];
      if (!first || !last) return;
      if (e.shiftKey && document.activeElement === first) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && document.activeElement === last) {
        e.preventDefault();
        first.focus();
      }
    };
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('keydown', onKey);
      main.forEach((el) => el.removeAttribute('inert'));
      prev?.focus();
    };
  }, [open, onClose]);
  if (!open) return null;
  const groups = groupModules(more, q);
  return (
    <div className="more-drawer" role="dialog" aria-modal="true" aria-label="Więcej" ref={ref}>
      <div className="more-head">
        <h2>Więcej</h2>
        <button type="button" className="more-close" onClick={onClose}>Zamknij</button>
      </div>
      <label className="sr-only" htmlFor="more-q">Szukaj modułu</label>
      <input id="more-q" type="search" placeholder="Szukaj modułu" value={q} onChange={(e) => setQ(e.target.value)} />
      <nav aria-label="Moduły">
        {settings ? (
          <a className="more-link more-settings" href="/ustawienia" aria-current={isCurrent(path, '/ustawienia') ? 'page' : undefined}>Ustawienia</a>
        ) : null}
        {groups.map((g) => (
          <section key={g.name} className="more-group">
            <h3>{g.name}</h3>
            <ul>
              {g.items.map((i) => (
                <li key={i.href}>
                  <a className="more-link" href={i.href} aria-current={isCurrent(path, i.href) ? 'page' : undefined}>{i.label}</a>
                </li>
              ))}
            </ul>
          </section>
        ))}
        {groups.length === 0 ? <p className="muted">Brak modułów pasujących do wyszukiwania.</p> : null}
      </nav>
      <div className="more-user">{logout}</div>
    </div>
  );
}

/** Nawigacja boczna (desktop) + dolna (mobile) z szuflada "Wiecej". Aktywna pozycja przez aria-current. */
export function ShellNav({ primary, more: moreAll, login, logout }: { primary: readonly string[]; more: readonly ShellLink[]; login: string; logout: ReactNode }) {
  const path = usePathname() ?? '/';
  const [disabledMods, setDisabledMods] = useState<string[]>([]);
  useEffect(() => setDisabledMods(readDisabledModules()), [path]);
  const more = filterEnabled(moreAll, disabledMods);
  const items = PRIMARY.filter((p) => primary.includes(p.href));
  const hasInbox = items.some((i) => i.href === '/inbox');
  const pending = usePendingCount(hasInbox);
  const [open, setOpen] = useState(false);
  const close = useCallback(() => setOpen(false), []);
  const hasSettings = items.some((i) => i.href === '/ustawienia');
  return (
    <>
      <aside className="shell-side">
        <a className="shell-brand" href="/">
          <span className="shell-logo" aria-hidden="true">
            A
          </span>
          AI Company OS
        </a>
        <nav className="shell-nav" aria-label="Główna">
          <ul>
            {items.map((i) => (
              <li key={i.href}>
                <a className="shell-link" href={i.href} aria-current={isCurrent(path, i.href) ? 'page' : undefined}>
                  <Ico d={i.icon} />
                  {i.label}
                  {i.href === '/inbox' ? <Badge n={pending} /> : null}
                </a>
              </li>
            ))}
          </ul>
          {more.length > 0 ? (
            <details className="shell-more">
              <summary>Wszystkie moduły ({more.length})</summary>
              <ul>
                {more.map((i) => (
                  <li key={i.href}>
                    <a className="shell-link" href={i.href} aria-current={isCurrent(path, i.href) ? 'page' : undefined}>
                      {i.label}
                    </a>
                  </li>
                ))}
              </ul>
            </details>
          ) : null}
        </nav>
        <div className="shell-user">
          <span>{login}</span>
          {logout}
        </div>
      </aside>
      <nav className="shell-tabbar" aria-label="Dolna">
        <ul>
          {tabbarItems(items).map((i) => (
            <li key={i.href}>
              <a href={i.href} aria-current={isCurrent(path, i.href) ? 'page' : undefined}>
                <span className="shell-ico-wrap">
                  <Ico d={i.icon} />
                  {i.href === '/inbox' ? <Badge n={pending} /> : null}
                </span>
                {i.label}
              </a>
            </li>
          ))}
          <li>
            <button type="button" className="shell-more-btn" aria-expanded={open} aria-haspopup="dialog" onClick={() => setOpen(true)}>
              <Ico d={MORE_ICO} />
              Więcej
            </button>
          </li>
        </ul>
      </nav>
      <MoreDrawer open={open} onClose={close} more={more} settings={hasSettings} logout={logout} path={path} />
    </>
  );
}
