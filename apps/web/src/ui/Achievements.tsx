import { ProgressBar } from './components';
import type { Achievement, BadgeIcon } from './model';

const PATHS: Record<BadgeIcon, string> = {
  flag: 'M6 21V4m0 0h11l-2 4 2 4H6',
  check: 'M5 12.5l4.5 4.5L19 7.5',
  broom: 'M4 20l7-7m0 0l3-8 5 5-8 3zM4 20h4',
  team: 'M9 11a3 3 0 1 0 0-6 3 3 0 0 0 0 6zm8 1a2.5 2.5 0 1 0 0-5M3 20c0-3.3 2.7-6 6-6s6 2.7 6 6m3-5c2 .4 3 2 3 5',
  chart: 'M5 20V10m7 10V4m7 16v-7',
  ten: 'M6 7v10M10 7h4v10h-4zM18 7v10',
  hundred: 'M4 7v10M8 7h3v10H8zM13 7h3v10h-3z',
  crowd: 'M7 10a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5zm10 0a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5zM12 14a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM4 20c0-2.5 1.5-4 3-4m13 4c0-2.5-1.500-4-3-4M8 20c0-2.5 1.800-4 4-4s4 1.500 4 4',
  sun: 'M12 16a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM12 3v2m0 14v2M3 12h2m14 0h2M5.600 5.600L7 7m10 10l1.400 1.400M5.600 18.400L7 17M17 7l1.400-1.400',
  brain: 'M9 5a3 3 0 0 0-3 3 3 3 0 0 0-1 5 3 3 0 0 0 4 3V5zm6 0a3 3 0 0 1 3 3 3 3 0 0 1 1 5 3 3 0 0 1-4 3V5z',
  bolt: 'M13 3L5 14h6l-1 7 8-11h-6z',
  star: 'M12 3l2.800 5.700 6.200.9-4.500 4.400 1 6.200L12 17.200 6.500 20.200l1-6.200L3 9.600l6.200-.9z',
};

export function BadgeGlyph({ icon }: { icon: BadgeIcon }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">
      <path d={PATHS[icon]} />
    </svg>
  );
}

/** Ekran osiągnięć: ikona, nazwa, rzadkość, widoczny warunek i postęp (kontrast zablokowanych >= 4,5:1). */
export function AchievementGrid({ list }: { list: Achievement[] }) {
  const got = list.filter((a) => a.earned).length;
  return (
    <section aria-labelledby="ach-h" data-testid="achievements">
      <h3 id="ach-h">Osiągnięcia: {got} z {list.length}</h3>
      <ul className="ach-grid">
        {list.map((a) => (
          <li key={a.key} className="ach-card" data-earned={a.earned ? 'true' : 'false'}>
            <span className="ach-ico"><BadgeGlyph icon={a.icon} /></span>
            <span className="ach-name">
              {a.label}
              <span className="sr-only">{a.earned ? ' (zdobyta)' : ' (zablokowana)'}</span>
            </span>
            <span className="ach-cond">{a.earned ? 'Zdobyta. ' : 'Aby odblokować: '}{a.hint} <span className="ach-rarity">{a.rarity}</span></span>
            {!a.earned && a.progress ? (
              <span className="ach-prog">
                <ProgressBar value={a.progress.value} max={a.progress.max} label={`${a.label}: ${a.progress.value} z ${a.progress.max}`} />
              </span>
            ) : null}
          </li>
        ))}
      </ul>
    </section>
  );
}
