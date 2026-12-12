'use client';

import { useEffect, useState } from 'react';

const SECTIONS = [
  { id: 'set-comfort-sec', label: 'Wygoda' },
  { id: 'set-approvals', label: 'Akceptacje' },
  { id: 'set-ai-label', label: 'Oznaczenie AI' },
  { id: 'set-integrations', label: 'Integracje' },
] as const;

/** Lepki pasek sekcji ustawień z aktywną pozycją (aria-current) zależną od przewinięcia i hasha. */
export function SettingsNav() {
  const [active, setActive] = useState<string>(SECTIONS[0].id);
  useEffect(() => {
    const fromHash = () => {
      const h = window.location.hash.slice(1);
      if (SECTIONS.some((s) => s.id === h)) setActive(h);
    };
    fromHash();
    window.addEventListener('hashchange', fromHash);
    let io: IntersectionObserver | undefined;
    if (typeof IntersectionObserver !== 'undefined') {
      io = new IntersectionObserver(
        (entries) => {
          const vis = entries.filter((e) => e.isIntersecting).sort((a, b) => a.boundingClientRect.top - b.boundingClientRect.top)[0];
          if (vis) setActive(vis.target.id);
        },
        { rootMargin: '-20% 0px -60% 0px' },
      );
      for (const s of SECTIONS) {
        const el = document.getElementById(s.id);
        if (el) io.observe(el);
      }
    }
    return () => {
      window.removeEventListener('hashchange', fromHash);
      io?.disconnect();
    };
  }, []);
  return (
    <nav className="st-nav ui-card" aria-label="Sekcje ustawień">
      <ul>
        {SECTIONS.map((s) => (
          <li key={s.id}>
            <a href={`#${s.id}`} aria-current={active === s.id ? 'true' : undefined} onClick={() => setActive(s.id)}>
              {s.label}
            </a>
          </li>
        ))}
      </ul>
    </nav>
  );
}
