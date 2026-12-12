import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { motion } from 'framer-motion';
import type { AgentStatus, StudioState } from '../engine/types';
import AgentCard from '../components/AgentCard';
import FlowLines, { CHANNEL_META, type Channel } from '../components/FlowLines';

export interface OfficeViewProps {
  state: StudioState;
}

type Pos = Record<string, { x: number; y: number }>;

export default function OfficeView({ state }: OfficeViewProps) {
  const ids = Object.keys(state.agents);
  const idsKey = ids.join('|');
  const containerRef = useRef<HTMLDivElement>(null);
  const cardRefs = useRef<Record<string, HTMLDivElement | null>>({});
  const [layout, setLayout] = useState<{ w: number; h: number; pos: Pos }>({ w: 0, h: 0, pos: {} });

  useLayoutEffect(() => {
    const c = containerRef.current;
    if (!c) return;
    const measure = () => {
      const cr = c.getBoundingClientRect();
      const pos: Pos = {};
      for (const id of idsKey.split('|')) {
        const el = cardRefs.current[id];
        if (!el) continue;
        const r = el.getBoundingClientRect();
        pos[id] = { x: r.left - cr.left + r.width / 2, y: r.top - cr.top + r.height / 2 };
      }
      setLayout({ w: cr.width, h: cr.height, pos });
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(c);
    return () => ro.disconnect();
  }, [idsKey]);

  // Licznik zrobionych zadań: każde przejście statusu w "done".
  const prev = useRef<Record<string, AgentStatus>>({});
  const [doneCounts, setDoneCounts] = useState<Record<string, number>>({});
  useEffect(() => {
    const inc: string[] = [];
    for (const id of Object.keys(state.agents)) {
      const s = state.agents[id]?.status ?? 'idle';
      if (s === 'done' && prev.current[id] !== 'done') inc.push(id);
      prev.current[id] = s;
    }
    if (inc.length) {
      setDoneCounts((d) => {
        const n = { ...d };
        inc.forEach((id) => {
          n[id] = (n[id] ?? 0) + 1;
        });
        return n;
      });
    }
  }, [state.agents]);

  const lastMessage = state.messages[state.messages.length - 1];
  const activeCount = ids.filter((id) => ['thinking', 'working'].includes(state.agents[id]?.status ?? 'idle')).length;

  return (
    <div className="relative flex h-full w-full flex-col overflow-hidden bg-slate-950 px-10 py-8 text-slate-100">
      <div className="pointer-events-none absolute -left-40 -top-40 h-[600px] w-[600px] rounded-full bg-sky-500/10 blur-3xl" />
      <div className="pointer-events-none absolute -bottom-40 -right-40 h-[600px] w-[600px] rounded-full bg-violet-500/10 blur-3xl" />

      <header className="relative z-10 mb-8 flex items-end justify-between">
        <div>
          <div className="text-xl font-medium uppercase tracking-[0.3em] text-sky-400">AI Company OS</div>
          <h1 className="mt-2 text-6xl font-bold tracking-tight">Biuro agentów</h1>
          <p className="mt-2 text-2xl text-slate-400">Zespół cyfrowych pracowników, który działa razem w jednej firmie</p>
        </div>
        <div className="flex flex-col items-end gap-3">
          <div className="text-2xl text-slate-300">
            Aktywnych agentów: <span className="font-bold tabular-nums text-sky-400">{activeCount}</span>
            <span className="text-slate-500"> / {ids.length}</span>
          </div>
          <div className="flex gap-5">
            {(Object.keys(CHANNEL_META) as Channel[]).map((ch) => (
              <div key={ch} className="flex items-center gap-2 text-xl text-slate-300">
                <span className="block h-3.5 w-3.5 rounded-full" style={{ backgroundColor: CHANNEL_META[ch].color }} />
                {CHANNEL_META[ch].label}
              </div>
            ))}
          </div>
        </div>
      </header>

      <div ref={containerRef} className="relative z-10 flex-1">
        <div className="grid h-full grid-cols-2 content-start gap-x-10 gap-y-6">
          {ids.map((id) => {
            const a = state.agents[id];
            if (!a) return null;
            return (
              <AgentCard
                key={id}
                ref={(el) => {
                  cardRefs.current[id] = el;
                }}
                def={a.def}
                status={a.status}
                note={a.note}
                lastTool={a.lastTool}
                doneCount={doneCounts[id] ?? 0}
              />
            );
          })}
        </div>
        <FlowLines width={layout.w} height={layout.h} positions={layout.pos} messages={state.messages} />
      </div>

      <footer className="relative z-10 mt-6 h-16">
        {lastMessage && (
          <motion.div
            key={`${lastMessage.t}-${lastMessage.from}-${lastMessage.to}`}
            initial={{ opacity: 0, y: 16 }}
            animate={{ opacity: 1, y: 0 }}
            className="flex items-center gap-4 rounded-2xl border border-slate-700/60 bg-slate-900/80 px-6 py-3 text-2xl"
          >
            <span
              className="block h-4 w-4 shrink-0 rounded-full"
              style={{ backgroundColor: CHANNEL_META[lastMessage.channel].color }}
            />
            <span className="shrink-0 font-semibold text-slate-200">
              {state.agents[lastMessage.from]?.def.name ?? lastMessage.from} →{' '}
              {state.agents[lastMessage.to]?.def.name ?? lastMessage.to}
            </span>
            <span className="truncate text-slate-400">{lastMessage.text}</span>
          </motion.div>
        )}
      </footer>
    </div>
  );
}
