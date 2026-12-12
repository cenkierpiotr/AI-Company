import type { ReactNode } from 'react';

export type IllustrationKind = 'inbox' | 'team' | 'office' | 'report' | 'chart' | 'ceo' | 'rocket' | 'shield' | 'search' | 'bell' | 'hire' | 'check' | 'desk' | 'doc';

// Ilustracje SVG w kolorach marki (bez atrybutów style, zgodne z CSP). Wspólna baza: poświata, siatka, element główny, iskry.
const G = '#c6f432';
const S1 = '#1a1e15';
const S2 = '#2a3022';
const DIM = '#a5ae96';
const WARN = '#ffc247';
const INFO = '#6bc7ff';

const Base = ({ children }: { children: ReactNode }) => (
  <>
    <defs>
      <radialGradient id="ill-glow" cx="50%" cy="55%" r="55%">
        <stop offset="0" stopColor={G} stopOpacity="0.28" />
        <stop offset="1" stopColor={G} stopOpacity="0" />
      </radialGradient>
      <linearGradient id="ill-card" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0" stopColor="#232a1b" />
        <stop offset="1" stopColor="#151910" />
      </linearGradient>
    </defs>
    <ellipse cx="80" cy="64" rx="74" ry="52" fill="url(#ill-glow)" />
    <path d="M14 108h132" stroke={S2} strokeWidth="2" strokeLinecap="round" strokeDasharray="2 8" />
    {children}
    <g fill={G}>
      <circle cx="18" cy="30" r="2.2" opacity="0.9" />
      <circle cx="146" cy="22" r="1.8" opacity="0.7" />
      <path d="M140 84l1.6 4 4 1.6-4 1.6-1.6 4-1.6-4-4-1.6 4-1.6z" opacity="0.8" />
    </g>
  </>
);

const Card = ({ x, y, w, h }: { x: number; y: number; w: number; h: number }) => <rect x={x} y={y} width={w} height={h} rx="10" fill="url(#ill-card)" stroke={S2} strokeWidth="2" />;
const Person = ({ cx, cy, r, accent }: { cx: number; cy: number; r: number; accent?: string }) => (
  <>
    <circle cx={cx} cy={cy} r={r} fill={S1} stroke={accent ?? G} strokeWidth="2.5" />
    <path d={`M${cx - r * 1.7} ${cy + r * 2.7}c0-${r * 1.5} ${r * 0.8}-${r * 1.9} ${r * 1.7}-${r * 1.9}s${r * 1.7} ${r * 0.4} ${r * 1.7} ${r * 1.9}`} fill={S1} stroke={accent ?? G} strokeWidth="2.5" strokeLinecap="round" />
  </>
);
const Check = ({ cx, cy, r }: { cx: number; cy: number; r: number }) => (
  <>
    <circle cx={cx} cy={cy} r={r} fill={G} />
    <path d={`M${cx - r * 0.45} ${cy}l${r * 0.35} ${r * 0.38} ${r * 0.65}-${r * 0.8}`} fill="none" stroke="#0b0d0a" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" />
  </>
);

const PATHS: Record<IllustrationKind, ReactNode> = {
  inbox: (
    <>
      <Card x={26} y={34} w={108} h={70} />
      <path d="M26 72h34l8 14h24l8-14h34" fill="none" stroke={G} strokeWidth="3" strokeLinejoin="round" />
      <rect x="44" y="20" width="72" height="12" rx="4" fill={S2} />
      <rect x="52" y="44" width="40" height="5" rx="2.5" fill={DIM} opacity="0.6" />
      <rect x="52" y="55" width="26" height="5" rx="2.5" fill={DIM} opacity="0.35" />
      <Check cx={128} cy={32} r={13} />
    </>
  ),
  team: (
    <>
      <Person cx={42} cy={58} r={9} accent={INFO} />
      <Person cx={118} cy={58} r={9} accent={WARN} />
      <Person cx={80} cy={46} r={13} />
      <path d="M34 108c2-12 8-17 18-17M126 108c-2-12-8-17-18-17" stroke={S2} strokeWidth="2" fill="none" strokeLinecap="round" />
    </>
  ),
  office: (
    <>
      <Card x={20} y={30} w={120} h={76} />
      <path d="M20 66h120M80 30v76" stroke={S2} strokeWidth="2" />
      <rect x="30" y="42" width="22" height="12" rx="3" fill={S2} />
      <rect x="100" y="76" width="22" height="12" rx="3" fill={S2} />
      <circle cx="41" cy="38" r="5" fill={G} />
      <circle cx="111" cy="72" r="5" fill={WARN} />
      <circle cx="57" cy="86" r="5" fill={INFO} />
      <circle cx="108" cy="46" r="5" fill="none" stroke={DIM} strokeWidth="2" strokeDasharray="3 3" />
    </>
  ),
  report: (
    <>
      <Card x={42} y={18} w={76} h={92} />
      <rect x="54" y="32" width="30" height="6" rx="3" fill={G} />
      <path d="M54 50h52M54 62h52M54 74h32" stroke={DIM} strokeWidth="3.5" strokeLinecap="round" opacity="0.7" />
      <path d="M54 94l12-10 10 6 18-18" fill="none" stroke={G} strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" />
      <Check cx={116} cy={96} r={13} />
    </>
  ),
  chart: (
    <>
      <Card x={22} y={22} w={116} h={84} />
      <path d="M36 92V60M56 92V46M76 92V66M96 92V38M116 92V52" stroke={S2} strokeWidth="9" strokeLinecap="round" />
      <path d="M36 92V70M56 92V54M76 92V74M96 92V44M116 92V58" stroke={G} strokeWidth="9" strokeLinecap="round" opacity="0.85" />
      <path d="M32 50l24-14 20 12 22-18 28 8" fill="none" stroke={WARN} strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" />
    </>
  ),
  ceo: (
    <>
      <circle cx="80" cy="50" r="24" fill={S1} stroke={G} strokeWidth="3" />
      <path d="M70 48h4M86 48h4M72 60c4 4 12 4 16 0" stroke={G} strokeWidth="3" strokeLinecap="round" fill="none" />
      <path d="M80 26v-8" stroke={G} strokeWidth="3" strokeLinecap="round" />
      <circle cx="80" cy="15" r="4" fill={G} />
      <path d="M46 108c0-18 14-28 34-28s34 10 34 28" fill={S1} stroke={S2} strokeWidth="2.5" />
      <path d="M74 84l6 8 6-8" fill="none" stroke={G} strokeWidth="2.5" strokeLinejoin="round" />
    </>
  ),
  rocket: (
    <>
      <path d="M80 14c16 14 22 38 14 62H66c-8-24-2-48 14-62z" fill="url(#ill-card)" stroke={G} strokeWidth="3" strokeLinejoin="round" />
      <circle cx="80" cy="44" r="9" fill={S1} stroke={INFO} strokeWidth="3" />
      <path d="M66 62L50 78l16-2zM94 62l16 16-16-2z" fill={S1} stroke={G} strokeWidth="2.5" strokeLinejoin="round" />
      <path d="M72 80c0 10 4 18 8 24 4-6 8-14 8-24" fill={WARN} opacity="0.9" />
    </>
  ),
  shield: (
    <>
      <path d="M80 14l36 12v28c0 24-16 40-36 48-20-8-36-24-36-48V26z" fill="url(#ill-card)" stroke={G} strokeWidth="3" strokeLinejoin="round" />
      <rect x="66" y="52" width="28" height="22" rx="5" fill={S1} stroke={G} strokeWidth="2.5" />
      <path d="M71 52v-6a9 9 0 0118 0v6" fill="none" stroke={G} strokeWidth="2.5" />
      <circle cx="80" cy="63" r="3" fill={G} />
    </>
  ),
  search: (
    <>
      <Card x={24} y={26} w={96} h={72} />
      <path d="M38 46h50M38 58h34M38 70h42" stroke={DIM} strokeWidth="3.5" strokeLinecap="round" opacity="0.6" />
      <circle cx="108" cy="78" r="20" fill={S1} stroke={G} strokeWidth="3.5" />
      <path d="M122 92l16 16" stroke={G} strokeWidth="5" strokeLinecap="round" />
    </>
  ),
  bell: (
    <>
      <path d="M80 20c-18 0-28 14-28 32 0 18-8 22-12 28h80c-4-6-12-10-12-28 0-18-10-32-28-32z" fill="url(#ill-card)" stroke={G} strokeWidth="3" strokeLinejoin="round" />
      <path d="M70 88a10 10 0 0020 0" fill="none" stroke={G} strokeWidth="3" strokeLinecap="round" />
      <circle cx="112" cy="30" r="9" fill={WARN} />
    </>
  ),
  hire: (
    <>
      <Card x={30} y={26} w={100} h={78} />
      <Person cx={62} cy={54} r={10} />
      <path d="M84 48h34M84 62h34M84 76h22M42 92h76" stroke={DIM} strokeWidth="3.5" strokeLinecap="round" opacity="0.6" />
      <Check cx={122} cy={90} r={13} />
    </>
  ),
  check: (
    <>
      <circle cx="80" cy="60" r="38" fill={S1} stroke={G} strokeWidth="3.5" />
      <circle cx="80" cy="60" r="28" fill="none" stroke={S2} strokeWidth="2" strokeDasharray="3 6" />
      <path d="M62 60l13 13 25-28" fill="none" stroke={G} strokeWidth="7" strokeLinecap="round" strokeLinejoin="round" />
    </>
  ),
  desk: (
    <>
      <rect x="28" y="62" width="104" height="14" rx="5" fill="url(#ill-card)" stroke={G} strokeWidth="2.5" />
      <path d="M40 76v28M120 76v28" stroke={S2} strokeWidth="5" strokeLinecap="round" />
      <rect x="62" y="34" width="36" height="24" rx="4" fill={S1} stroke={DIM} strokeWidth="2.5" />
      <path d="M80 58v4M70 62h20" stroke={DIM} strokeWidth="2.5" strokeLinecap="round" />
      <path d="M71 46h18" stroke={G} strokeWidth="2.5" strokeLinecap="round" strokeDasharray="1 5" />
    </>
  ),
  doc: (
    <>
      <Card x={46} y={16} w={68} h={90} />
      <path d="M96 16v20h18" fill={S2} stroke={S2} strokeWidth="2" />
      <path d="M58 52h44M58 64h44M58 76h28" stroke={DIM} strokeWidth="3.5" strokeLinecap="round" opacity="0.6" />
      <circle cx="104" cy="90" r="9" fill="none" stroke={G} strokeWidth="3" />
    </>
  ),
};

/** Dekoracyjna ilustracja (aria-hidden); znaczenie niesie zawsze tekst obok. */
export function Illustration({ kind }: { kind: IllustrationKind }) {
  return (
    <svg viewBox="0 0 160 120" aria-hidden="true" focusable="false" className="ui-ill" data-kind={kind}>
      <Base>{PATHS[kind]}</Base>
    </svg>
  );
}
