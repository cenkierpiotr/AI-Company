import type { ReactNode } from 'react';
import { Illustration, type IllustrationKind } from './Illustration';
import { identityOf, portraitSrc, type Gender } from './agent-identity';
import { STATUS_LABEL, type AgentStatus, type LevelInfo } from './model';

export function Card({ title, headingId, actions, active, children, className, testId }: { title?: string; headingId?: string; actions?: ReactNode; active?: boolean; children: ReactNode; className?: string; testId?: string }) {
  return (
    <section className={`ui-card ${className ?? ''}`.trim()} data-active={active ? 'true' : undefined} aria-labelledby={title && headingId ? headingId : undefined} data-testid={testId}>
      {title ? (
        <div className="ui-card-h">
          <h2 id={headingId}>{title}</h2>
          {actions}
        </div>
      ) : null}
      {children}
    </section>
  );
}

export function Badge({ children, earned, tone }: { children: ReactNode; earned?: boolean; tone?: 'warn' | 'danger' }) {
  return (
    <span className="ui-badge" data-earned={earned ? 'true' : undefined} data-tone={tone}>
      {children}
    </span>
  );
}

/** Pasek postępu oparty o element progress (bez inline style, zgodny z CSP). */
export function ProgressBar({ value, max, label, valueText }: { value: number; max: number; label: string; valueText?: string }) {
  return <progress className="ui-progress" value={value} max={max} aria-label={label} {...(valueText ? { 'aria-valuetext': valueText } : {})} />;
}

export function LevelBar({ info }: { info: LevelInfo }) {
  const text = info.next === null ? `Poziom ${info.level} (maks.)` : `Poziom ${info.level}`;
  return (
    <div className="ui-level" data-testid="level-bar">
      <span className="ui-level-n">{text}</span>
      <ProgressBar
        value={info.next === null ? 1 : info.xp - info.floor}
        max={info.next === null ? 1 : info.next - info.floor}
        label={info.next === null ? 'Najwyższy poziom firmy' : `Postęp do poziomu ${info.level + 1}`}
        valueText={info.next === null ? `${info.xp} XP, poziom maksymalny` : `${info.xp} z ${info.next} XP, do następnego poziomu brakuje ${info.next - info.xp}`}
      />
      <span className="ui-level-xp" data-testid="level-xp">{info.next === null ? `${info.xp} XP` : `${info.xp} / ${info.next} XP`}</span>
    </div>
  );
}

const STATUS_GLYPH: Record<AgentStatus, string> = {
  active: 'M12 5.5a6.5 6.5 0 1 0 0 13 6.5 6.5 0 0 0 0-13z',
  waiting: 'M12 6v6l4 2M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18z',
  idle: 'M9 7v10M15 7v10',
};

/** Status: kolor + kształt (pełna kropka, zegar, pauza) + tekst dla czytników (WCAG 1.4.1). */
export function StatusDot({ status, quiet }: { status: AgentStatus; quiet?: boolean }) {
  const a11y = quiet ? { 'aria-hidden': true as const } : { role: 'img' as const, 'aria-label': `Status: ${STATUS_LABEL[status]}` };
  return (
    <span className="ui-dot" data-status={status} {...a11y}>
      <svg viewBox="0 0 24 24" fill={status === 'active' ? 'currentColor' : 'none'} stroke="currentColor" strokeWidth="3" strokeLinecap="round" focusable="false" aria-hidden="true">
        <path d={STATUS_GLYPH[status]} />
      </svg>
    </span>
  );
}

/** Awatar agenta: syntetyczny portret AI (stały dla id, zgodny z płcią z imienia) z plakietką "AI" i kropką statusu. */
/** `decorative`: imię jest obok w tekście, więc obrazek ma pusty alt (bez dubli dla czytnika); status mówi tekst obok. */
export function AgentAvatar({ id, name, size = 'md', status, gender, eager, decorative }: { id: string; name: string; size?: 'sm' | 'md' | 'lg' | 'xl'; status?: AgentStatus; gender?: Gender; eager?: boolean; decorative?: boolean }) {
  const idn = identityOf(id, { name, gender: gender ?? null });
  const px = size === 'xl' ? 96 : size === 'lg' ? 64 : size === 'md' ? 40 : 32;
  return (
    <span className={`ui-avatar ui-avatar-${size}`} data-kind="ai" data-portrait={idn.n}>
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img
        src={portraitSrc(idn.n, px > 48 ? 192 : 96)}
        srcSet={`${portraitSrc(idn.n, 96)} 96w, ${portraitSrc(idn.n, 192)} 192w`}
        sizes={`${px}px`}
        alt={decorative ? '' : `awatar AI: ${name}`}
        width={px}
        height={px}
        loading={eager ? 'eager' : 'lazy'}
        decoding="async"
      />
      <span className="ui-avatar-ai" aria-hidden="true">AI</span>
      {status ? <StatusDot status={status} quiet={decorative === true} /> : null}
    </span>
  );
}

/** Kafelek osoby: portret + imię + podpis; spójny w pulpicie, biurze, skrzynce i raportach. */
export function AgentChip({ id, name, sub, size = 'md', status, gender }: { id: string; name?: string | null; sub?: ReactNode; size?: 'sm' | 'md' | 'lg' | 'xl'; status?: AgentStatus; gender?: Gender }) {
  const idn = identityOf(id, { name: name ?? null, gender: gender ?? null });
  return (
    <span className="ui-chip">
      <AgentAvatar id={id} name={idn.displayName} size={size} gender={idn.gender} decorative {...(status ? { status } : {})} />
      <span className="ui-chip-t">
        <strong>{idn.displayName}<span className="sr-only"> (agent AI{status ? `, ${STATUS_LABEL[status]}` : ''})</span></strong>
        {sub ? <span className="muted ui-chip-s">{sub}</span> : null}
      </span>
    </span>
  );
}

export function BigButton({ children, href, variant, block, ...rest }: { children: ReactNode; href?: string; variant?: 'ghost' | 'danger'; block?: boolean } & Omit<React.ButtonHTMLAttributes<HTMLButtonElement>, 'children'>) {
  if (href) {
    return (
      <a className="ui-btn" href={href} data-variant={variant} data-block={block ? 'true' : undefined}>
        {children}
      </a>
    );
  }
  return (
    <button className="ui-btn" data-variant={variant} data-block={block ? 'true' : undefined} {...rest}>
      {children}
    </button>
  );
}

export function EmptyState({ kind, text, action }: { kind: IllustrationKind; text: string; action?: { href: string; label: string } }) {
  return (
    <div className="ui-empty">
      <Illustration kind={kind} />
      <p>{text}</p>
      {action ? <BigButton href={action.href}>{action.label}</BigButton> : null}
    </div>
  );
}

export function Skeleton({ lines = 3 }: { lines?: number }) {
  return (
    <div className="ui-grid" role="status" aria-label="Wczytywanie">
      {Array.from({ length: lines }, (_, i) => (
        <div key={i} className="ui-skeleton" />
      ))}
    </div>
  );
}

/** Dymek przewodnika: jeden następny krok na ekran. */
export function GuideBubble({ title, text, action }: { title: string; text: string; action?: { href: string; label: string } }) {
  return (
    <aside className="ui-guide" aria-label="Następny krok" data-testid="guide">
      <AgentAvatar id="ai-ceo" name="Ania" gender="K" size="lg" status="active" />
      <div>
        <span className="ui-guide-who muted">Ania, Twoja asystentka AI</span>
        <strong>{title}</strong>
        <p>{text}</p>
        {action ? <BigButton href={action.href}>{action.label}</BigButton> : null}
      </div>
    </aside>
  );
}

export function PageTransition({ children }: { children: ReactNode }) {
  return <div className="ui-page">{children}</div>;
}
