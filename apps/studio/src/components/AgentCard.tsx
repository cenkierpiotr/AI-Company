import { forwardRef } from 'react';
import { motion } from 'framer-motion';
import { Avatar, kindOfName } from '../avatar/Avatar';
import type { AgentDef, AgentStatus, Role } from '../engine/types';

export const STATUS_META: Record<AgentStatus, { label: string; color: string; glow: string }> = {
  idle: { label: 'Bezczynny', color: '#64748b', glow: 'rgba(100,116,139,0.25)' },
  thinking: { label: 'Myśli', color: '#a78bfa', glow: 'rgba(167,139,250,0.45)' },
  working: { label: 'Pracuje', color: '#38bdf8', glow: 'rgba(56,189,248,0.5)' },
  waiting_human: { label: 'Czeka na człowieka', color: '#fbbf24', glow: 'rgba(251,191,36,0.5)' },
  done: { label: 'Gotowe', color: '#34d399', glow: 'rgba(52,211,153,0.45)' },
  error: { label: 'Błąd', color: '#f87171', glow: 'rgba(248,113,113,0.55)' },
};

export const ROLE_LABEL: Record<Role, string> = {
  ksiegowosc: 'Księgowość',
  sprzedaz: 'Sprzedaż',
  obsluga: 'Obsługa klienta',
  compliance: 'Compliance',
  it: 'IT',
  zarzad: 'Zarząd',
  zakupy: 'Zakupy',
  finanse: 'Finanse',
  hr: 'HR',
  marketing: 'Marketing',
  logistyka: 'Logistyka',
  prawny: 'Prawny',
  audytor: 'Audytor',
  zewnetrzny: 'Podmiot zewnętrzny',
};

export interface AgentCardProps {
  def: AgentDef;
  status: AgentStatus;
  note?: string;
  lastTool?: string;
  doneCount: number;
}

function ThinkingDots({ color }: { color: string }) {
  return (
    <span className="inline-flex items-center gap-1" aria-hidden>
      {[0, 1, 2].map((i) => (
        <motion.span
          key={i}
          className="block h-2 w-2 rounded-full"
          style={{ backgroundColor: color }}
          animate={{ opacity: [0.2, 1, 0.2], y: [0, -4, 0] }}
          transition={{ duration: 1.1, repeat: Infinity, delay: i * 0.18, ease: 'easeInOut' }}
        />
      ))}
    </span>
  );
}

const AgentCard = forwardRef<HTMLDivElement, AgentCardProps>(function AgentCard(
  { def, status, note, lastTool, doneCount },
  ref,
) {
  const meta = STATUS_META[status];
  const active = status !== 'idle';
  const pulseSpeed = status === 'error' ? 0.8 : status === 'working' ? 1.4 : 2.2;

  return (
    <motion.div
      ref={ref}
      layout
      className="relative flex flex-col gap-3 overflow-hidden rounded-3xl border bg-slate-900/80 p-6 backdrop-blur"
      style={{ borderColor: meta.color + '66' }}
      animate={{ boxShadow: `0 0 ${active ? 48 : 12}px ${meta.glow}` }}
      transition={{ duration: 0.5 }}
    >
      <div
        className="pointer-events-none absolute inset-x-0 top-0 h-1"
        style={{ background: `linear-gradient(90deg, transparent, ${meta.color}, transparent)` }}
      />
      <div className="flex items-center gap-5">
        <div className="relative flex h-24 w-24 shrink-0 items-center justify-center">
          {active && (
            <motion.span
              className="absolute inset-0 rounded-full"
              style={{ backgroundColor: meta.color }}
              animate={{ scale: [1, 1.45], opacity: [0.45, 0] }}
              transition={{ duration: pulseSpeed, repeat: Infinity, ease: 'easeOut' }}
            />
          )}
          <motion.div
            className="relative flex h-24 w-24 items-center justify-center rounded-full border-2 bg-slate-800 text-5xl"
            style={{ borderColor: meta.color }}
            animate={active ? { scale: [1, 1.05, 1] } : { scale: 1 }}
            transition={{ duration: pulseSpeed, repeat: Infinity, ease: 'easeInOut' }}
          >
            <Avatar id={def.id} name={def.name} kind={kindOfName(def.name)} size="lg" />
          </motion.div>
        </div>
        <div className="min-w-0 flex-1">
          <div className="truncate text-2xl font-semibold text-slate-50">{def.name}</div>
          <div className="mt-1 text-lg text-slate-400">{ROLE_LABEL[def.role]}</div>
        </div>
      </div>

      <div className="flex items-center gap-3">
        <span
          className="inline-flex items-center gap-2 rounded-full px-4 py-1.5 text-lg font-medium"
          style={{ backgroundColor: meta.color + '22', color: meta.color }}
        >
          <motion.span
            className="block h-3 w-3 rounded-full"
            style={{ backgroundColor: meta.color }}
            animate={active ? { opacity: [1, 0.3, 1] } : { opacity: 1 }}
            transition={{ duration: pulseSpeed, repeat: Infinity }}
          />
          {meta.label}
        </span>
        {status === 'thinking' && <ThinkingDots color={meta.color} />}
      </div>

      <div className="min-h-[1.75rem] truncate text-lg text-slate-300">{note ?? ' '}</div>

      <div className="mt-1 flex items-center justify-between border-t border-slate-700/60 pt-3 text-lg">
        <div className="flex min-w-0 items-center gap-2 text-slate-400">
          <span aria-hidden>🛠️</span>
          <span className="truncate font-mono text-base text-slate-300">{lastTool ?? 'brak narzędzia'}</span>
        </div>
        <div className="flex shrink-0 items-center gap-2 text-slate-400">
          <span>Zrobione</span>
          <motion.span
            key={doneCount}
            initial={{ scale: 1.6, color: '#34d399' }}
            animate={{ scale: 1, color: '#f8fafc' }}
            className="min-w-[2ch] text-right text-2xl font-bold tabular-nums"
          >
            {doneCount}
          </motion.span>
        </div>
      </div>
    </motion.div>
  );
});

export default AgentCard;
