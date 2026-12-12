import type { ReactNode } from 'react';
import { Avatar } from '../avatar/Avatar';
import { AgentAvatar, AgentChip, Badge } from './components';
import { Illustration, type IllustrationKind } from './Illustration';
import { IllustrationExtra, ModuleIcon, type ExtraKind, type ModuleGlyph } from './IllustrationExtra';
import { ModuleDisabledMark } from './ModuleDisabledMark';
import { enumLabel, enumTone, intentLabel, looksLikeCode } from './labels';

// Wspólna rama ekranów modułów (UI v2): nagłówek z ikoną, plakietka trybu draft, stany, osoby i komórki tabel.
// Style: app/ui-v2-modules.css (prefiks mf-).

export function DraftBadge() {
  return (
    <p className="mod-draft mf-draft" data-testid="mod-draft">
      <span className="mf-pill">Tylko podgląd</span>
      <span>Zmiany zawsze czekają na Twoje tak.</span>
    </p>
  );
}

export function PageHeader({ slug, glyph, title, description, draft, headingId = 'mod-title', actions, owner: ownerProp }: { slug?: string; glyph?: ModuleGlyph; title: ReactNode; description?: ReactNode; draft?: boolean; headingId?: string; actions?: ReactNode; owner?: { id: string; name?: string | null } | null }) {
  // UX-25/R1-08: każdy moduł ma opiekuna (stały portret z puli wg slug); null wyłącza.
  const owner = ownerProp === null ? undefined : ownerProp ?? (slug ? { id: `opiekun-${slug}` } : undefined);
  return (
    <header className="mf-head">
      <span className="mf-ico">
        <ModuleIcon {...(slug ? { slug } : {})} {...(glyph ? { glyph } : {})} />
      </span>
      <div className="mf-head-t">
        <h1 id={headingId}>{title}</h1>
        {description ? <p className="muted">{description}</p> : null}
        {owner ? <p className="mf-owner muted">Odpowiada: <AgentChip id={owner.id} name={owner.name ?? null} size="sm" /></p> : null}
      </div>
      {actions ? <div className="mf-head-a">{actions}</div> : null}
      {draft ? <DraftBadge /> : null}
    </header>
  );
}

export type StateKind = 'idle' | 'loading' | 'empty' | 'disabled' | 'forbidden' | 'error';
const STATE_ART: Record<StateKind, { extra?: ExtraKind; base?: IllustrationKind; title: string }> = {
  idle: { extra: 'search', title: 'Gotowe do wyszukania' },
  loading: { title: 'Wczytuję dane' },
  empty: { base: 'report', title: 'Na razie pusto' },
  disabled: { extra: 'power', title: 'Ta funkcja jest jeszcze w przygotowaniu' },
  forbidden: { extra: 'lock', title: 'Brak dostępu' },
  error: { extra: 'alert', title: 'Coś poszło nie tak' },
};

/** Ładny stan ekranu: ilustracja, tytuł i komunikat. Rola i data-testid zachowane z wersji tekstowej. */
export function StateCard({ kind, text, testId, role, art }: { kind: StateKind; text: string; testId: string; role?: 'status' | 'alert'; art?: ExtraKind }) {
  const def = STATE_ART[kind];
  return (
    <div className="mf-state" data-state-kind={kind} data-testid={testId} {...(role ? { role } : {})}>
      {kind === 'loading' ? (
        <div className="mf-skel" aria-hidden="true">
          <div className="ui-skeleton" />
          <div className="ui-skeleton" />
          <div className="ui-skeleton" />
        </div>
      ) : art ? (
        <IllustrationExtra kind={art} />
      ) : def.extra ? (
        <IllustrationExtra kind={def.extra} />
      ) : def.base ? (
        <Illustration kind={def.base} />
      ) : null}
      {kind === 'disabled' ? <ModuleDisabledMark /> : null}
      <strong className="mf-state-t">{def.title}</strong>
      <p>{text}</p>
    </div>
  );
}

/** Sam awatar: agent AI jako portret z plakietką AI, człowiek (lub skrzynka) jako inicjały. */
export function PersonAvatar({ id, name, kind = 'ai', size = 'sm', photoRef }: { id: string; name: string; kind?: 'ai' | 'human'; size?: 'sm' | 'md' | 'lg'; photoRef?: string | null }) {
  if (kind === 'ai') return <AgentAvatar id={id} name={name} size={size} />;
  return <Avatar id={id} name={name} kind="human" size={size} photoRef={photoRef ?? null} />;
}

/** Osoba: agent AI jako portret z plakietką AI (AgentChip), człowiek jako awatar z inicjałami. */
export function PersonChip({ id, name, kind = 'ai', sub, size = 'sm' }: { id: string; name?: string | null; kind?: 'ai' | 'human'; sub?: ReactNode; size?: 'sm' | 'md' }) {
  if (kind === 'ai') return <AgentChip id={id} name={name ?? null} size={size} sub={sub} />;
  const label = (name ?? '').trim() || 'Osoba';
  return (
    <span className="ui-chip">
      <Avatar id={id} name={label} kind="human" size={size} />
      <span className="ui-chip-t">
        <strong>{label}</strong>
        {sub ? <span className="muted ui-chip-s">{sub}</span> : null}
      </span>
    </span>
  );
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ENUM_KEYS = /^(status|state|priority|severity|level|kind|direction|tone|scope|reason_?code|risk_?class|classification|access|role)$/i;
const AUDIT_ACTOR_KEYS = /^(actor|actor_?id|user_?id|subject)$/i;
const SECRET_KEY = /token|secret|hash|payload|password|key/i;

/** Bezpieczny podgląd obiektu: bez kluczy wrażliwych, skrócony, reszta w rozwijanych szczegółach. */
export function safeJson(v: unknown): string {
  const clean = (x: unknown, d: number): unknown => {
    if (Array.isArray(x)) return d > 2 ? '[…]' : x.slice(0, 10).map((i) => clean(i, d + 1));
    if (x && typeof x === 'object') {
      const o: Record<string, unknown> = {};
      for (const [k, val] of Object.entries(x as Record<string, unknown>)) o[k] = SECRET_KEY.test(k) ? '[ukryte]' : d > 2 ? '[…]' : clean(val, d + 1);
      return o;
    }
    return typeof x === 'string' && x.length > 120 ? `${x.slice(0, 120)}…` : x;
  };
  return JSON.stringify(clean(v, 0));
}

function JsonCell({ value }: { value: unknown }) {
  const t = safeJson(value);
  if (t.length <= 60) return <code className="mf-json">{t}</code>;
  return (
    <details className="mf-json-d">
      <summary>Szczegóły</summary>
      <code className="mf-json">{t}</code>
    </details>
  );
}

const AGENT_KEYS = /^(agent|persona)(_?id)?$/i;

/** Domyślny render komórki: kody intent.* jako polskie nazwy, enumy jako plakietki, agenci jako portrety, UUID skrócone. */
export function smartCell(row: Record<string, unknown>, key: string): ReactNode {
  const v = row[key];
  if (v === null || v === undefined) return <span className="mf-nil">brak danych</span>;
  if (typeof v === 'boolean') return v ? 'Tak' : 'Nie';
  if (typeof v === 'number') return String(v);
  if (typeof v === 'object') return <JsonCell value={v} />;
  const s = String(v);
  if (AUDIT_ACTOR_KEYS.test(key) && UUID.test(s)) return <span className="mf-actor" title={s}>Agent AI {s.slice(0, 8)}</span>;
  if (AGENT_KEYS.test(key) && s !== '') {
    const base = key.replace(/_?id$/i, '');
    const given = row[`${base}Name`] ?? row[`${base}_name`];
    return <PersonChip id={s} name={typeof given === 'string' ? given : null} />;
  }
  if (looksLikeCode(s)) return intentLabel(s);
  if (ENUM_KEYS.test(key) && s !== '') {
    const tone = enumTone(s);
    return <Badge {...(tone ? { tone } : {})}>{enumLabel(s)}</Badge>;
  }
  if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(s)) return <time dateTime={s}>{s.slice(8, 10)}.{s.slice(5, 7)}.{s.slice(0, 4)} {s.slice(11, 16)}</time>;
  if (UUID.test(s)) return <code className="mf-id" title={s}>{s.slice(0, 8)}</code>;
  return s;
}
