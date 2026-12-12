import type { ReactNode } from 'react';

// Dodatkowe ilustracje stanów i ikony modułów w stylu Illustration (kolory marki, bez atrybutów style).
export type ExtraKind = 'search' | 'lock' | 'alert' | 'power' | 'doc' | 'book' | 'shield' | 'people';

const F = '#1a1e15';
const S = '#2a3022';
const A = '#c6f432';
const D = '#a5ae96';

const PATHS: Record<ExtraKind, ReactNode> = {
  search: (
    <>
      <rect x="22" y="26" width="116" height="74" rx="12" fill={F} stroke={S} strokeWidth="2" />
      <path d="M40 48h50M40 62h34M40 76h42" stroke={D} strokeWidth="3" strokeLinecap="round" />
      <circle cx="108" cy="70" r="16" fill={F} stroke={A} strokeWidth="3" />
      <path d="M120 82l12 12" stroke={A} strokeWidth="4" strokeLinecap="round" />
    </>
  ),
  lock: (
    <>
      <rect x="44" y="52" width="72" height="52" rx="12" fill={F} stroke={S} strokeWidth="2" />
      <path d="M58 52V40a22 22 0 0 1 44 0v12" fill="none" stroke={A} strokeWidth="4" strokeLinecap="round" />
      <circle cx="80" cy="76" r="7" fill={A} />
      <path d="M80 80v10" stroke={A} strokeWidth="4" strokeLinecap="round" />
    </>
  ),
  alert: (
    <>
      <path d="M80 18 140 100H20z" fill={F} stroke={S} strokeWidth="2" strokeLinejoin="round" />
      <path d="M80 48v26" stroke="#ffc247" strokeWidth="5" strokeLinecap="round" />
      <circle cx="80" cy="88" r="4" fill="#ffc247" />
    </>
  ),
  power: (
    <>
      <circle cx="80" cy="62" r="40" fill={F} stroke={S} strokeWidth="2" />
      <path d="M80 36v26" stroke={A} strokeWidth="5" strokeLinecap="round" />
      <path d="M58 48a30 30 0 1 0 44 0" fill="none" stroke={D} strokeWidth="4" strokeLinecap="round" />
    </>
  ),
  doc: (
    <>
      <path d="M46 18h46l22 22v62a6 6 0 0 1-6 6H46a6 6 0 0 1-6-6V24a6 6 0 0 1 6-6z" fill={F} stroke={S} strokeWidth="2" strokeLinejoin="round" />
      <path d="M92 18v22h22" fill="none" stroke={D} strokeWidth="2" />
      <path d="M54 60h46M54 74h46M54 88h28" stroke={D} strokeWidth="3" strokeLinecap="round" />
      <circle cx="108" cy="92" r="12" fill={A} />
      <path d="m102 92 5 5 8-9" stroke="#0b0d0a" strokeWidth="3" fill="none" strokeLinecap="round" strokeLinejoin="round" />
    </>
  ),
  book: (
    <>
      <rect x="40" y="22" width="80" height="84" rx="10" fill={F} stroke={S} strokeWidth="2" />
      <path d="M52 22v84" stroke={A} strokeWidth="3" />
      <circle cx="86" cy="52" r="10" fill={F} stroke={A} strokeWidth="3" />
      <path d="M68 86c0-10 8-16 18-16s18 6 18 16" fill="none" stroke={A} strokeWidth="3" strokeLinecap="round" />
    </>
  ),
  shield: (
    <>
      <path d="M80 18 124 34v32c0 24-18 38-44 48C54 104 36 90 36 66V34z" fill={F} stroke={S} strokeWidth="2" strokeLinejoin="round" />
      <path d="m62 66 13 13 24-28" stroke={A} strokeWidth="5" fill="none" strokeLinecap="round" strokeLinejoin="round" />
    </>
  ),
  people: (
    <>
      <circle cx="80" cy="46" r="16" fill={F} stroke={A} strokeWidth="3" />
      <path d="M52 100c0-16 12-28 28-28s28 12 28 28" fill={F} stroke={A} strokeWidth="3" />
      <circle cx="34" cy="58" r="10" fill={F} stroke={S} strokeWidth="2" />
      <circle cx="126" cy="58" r="10" fill={F} stroke={S} strokeWidth="2" />
    </>
  ),
};

/** Ilustracja stanu (aria-hidden); znaczenie niesie zawsze tekst obok. */
export function IllustrationExtra({ kind }: { kind: ExtraKind }) {
  return (
    <svg viewBox="0 0 160 120" aria-hidden="true" focusable="false">
      {PATHS[kind]}
    </svg>
  );
}

export type ModuleGlyph = 'shield' | 'people' | 'chart' | 'doc' | 'cog' | 'box' | 'coin' | 'chat' | 'grid';

const G: Record<ModuleGlyph, ReactNode> = {
  shield: <path d="M12 3 20 6v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6z M8.5 12l2.5 2.5L16 9.5" />,
  people: <path d="M9 11a3 3 0 1 0 0-6 3 3 0 0 0 0 6zm8 1a2.5 2.5 0 1 0 0-5M3 20c0-3.3 2.7-6 6-6s6 2.7 6 6M16 14.5c2.7.2 5 2.3 5 5.5" />,
  chart: <path d="M4 20V4M4 20h16M8 16v-5M13 16V8M18 16v-9" />,
  doc: <path d="M7 3h7l5 5v13H7zM14 3v5h5M10 13h6M10 17h6" />,
  cog: <path d="M12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6zM12 3v3M12 18v3M3 12h3M18 12h3M5.6 5.6l2.1 2.1M16.3 16.3l2.1 2.1M18.4 5.6l-2.1 2.1M7.7 16.3l-2.1 2.1" />,
  box: <path d="M12 3 20 7.5v9L12 21l-8-4.5v-9zM4 7.5l8 4.5 8-4.5M12 12v9" />,
  coin: <path d="M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zM9 12h6M12 8v8" />,
  chat: <path d="M4 5h16v11H9l-5 4zM8 9h8M8 12h5" />,
  grid: <path d="M4 4h7v7H4zM13 4h7v7h-7zM4 13h7v7H4zM13 13h7v7h-7z" />,
};

const SLUG_GLYPH: Array<[RegExp, ModuleGlyph]> = [
  [/^(isms|qms|risk|internal-audit|controls|policies|legal|authorities|insurance|safety|bhp-esg|compliance|zgloszenie)/, 'shield'],
  [/^(hr|ai-hr|zespoly|ksiazka-adresowa|group|board|ai-literacy|time)/, 'people'],
  [/^(bi|strategy|investor-relations|pmo|lean-sixsigma|r-and-d|metryki|ekonomia|eval|agile|projects)/, 'chart'],
  [/^(dokumenty|canvas|procedures|templates|knowledge-mgmt|tasks)/, 'doc'],
  [/^(itsm|admin|webhooks|control-plane|change-mgmt|maintenance|industry)/, 'cog'],
  [/^(logistics|production|facilities)/, 'box'],
  [/^(finanse|sprzedaz)/, 'coin'],
  [/^(support|internal-comm|pr-comms)/, 'chat'],
];

export function glyphFor(slug: string | undefined): ModuleGlyph {
  const s = slug ?? '';
  for (const [re, g] of SLUG_GLYPH) if (re.test(s)) return g;
  return 'grid';
}

/** Ikona modułu (stroke currentColor), dobierana po slugu trasy. */
export function ModuleIcon({ slug, glyph }: { slug?: string; glyph?: ModuleGlyph }) {
  const g = glyph ?? glyphFor(slug);
  return (
    <svg viewBox="0 0 24 24" width="28" height="28" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">
      {G[g]}
    </svg>
  );
}
