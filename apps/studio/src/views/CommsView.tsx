import { AnimatePresence, motion } from 'framer-motion';
import { useEffect, useRef } from 'react';
import type { StudioState } from '../engine/types';
import { Avatar, kindOfName } from '../avatar/Avatar';

const CHANNEL: Record<string, { icon: string; label: string; color: string }> = {
  nats: { icon: '⚡', label: 'NATS', color: 'text-cyan-300 bg-cyan-500/10 border-cyan-400/30' },
  email: { icon: '✉️', label: 'E-mail', color: 'text-amber-300 bg-amber-500/10 border-amber-400/30' },
  sms: { icon: '💬', label: 'SMS', color: 'text-emerald-300 bg-emerald-500/10 border-emerald-400/30' },
  human: { icon: '🧑', label: 'Człowiek', color: 'text-fuchsia-300 bg-fuchsia-500/10 border-fuchsia-400/30' },
};

function CommsAvatar({ id, name, size }: { id: string; name: string; size: 'sm' | 'md' | 'lg' }) {
  return <Avatar id={id} name={name} kind={kindOfName(name)} size={size} />;
}

export default function CommsView({ state }: { state: StudioState }) {
  const endRef = useRef<HTMLDivElement>(null);
  const agents = state.agents;
  const nameOf = (id: string) => agents[id]?.def.name ?? id;
  const isAgent = (id: string) => id in agents;
  const typing = Object.entries(agents).filter(([, a]) => a.status === 'thinking' || a.status === 'working');
  const visible = state.messages.slice(-9);

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [state.messages.length]);

  return (
    <div className="flex h-full w-full flex-col bg-slate-950 p-10 text-slate-100">
      <header className="mb-6 flex items-center justify-between">
        <h2 className="text-4xl font-semibold tracking-tight">Komunikacja agentów</h2>
        <div className="flex items-center gap-3 text-xl text-slate-400">
          <span className="h-3 w-3 animate-pulse rounded-full bg-emerald-400" />
          AI Company OS na żywo
        </div>
      </header>
      <div className="flex min-h-0 flex-1 flex-col justify-end gap-5 overflow-hidden">
        <AnimatePresence initial={false}>
          {visible.map((m) => {
            const ch = CHANNEL[m.channel]!;
            const fromHuman = !isAgent(m.from) || m.channel === 'human';
            return (
              <motion.div
                key={`${m.t}-${m.from}-${m.to}-${m.channel}`}
                layout
                initial={{ opacity: 0, y: 60, scale: 0.94 }}
                animate={{ opacity: 1, y: 0, scale: 1 }}
                exit={{ opacity: 0, y: -30 }}
                transition={{ type: 'spring', stiffness: 260, damping: 26 }}
                className={`flex items-end gap-4 ${fromHuman ? 'flex-row-reverse' : ''}`}
              >
                <CommsAvatar id={m.from} name={nameOf(m.from)} size="lg" />
                <div
                  className={`max-w-[1200px] rounded-3xl border px-7 py-5 shadow-xl ${
                    fromHuman
                      ? 'rounded-br-md border-fuchsia-400/30 bg-fuchsia-950/60'
                      : 'rounded-bl-md border-slate-700 bg-slate-900'
                  }`}
                >
                  <div className="mb-2 flex items-center gap-3 text-lg text-slate-400">
                    <span className="font-semibold text-slate-200">{nameOf(m.from)}</span>
                    <span>→</span>
                    <span>{nameOf(m.to)}</span>
                    <span className={`ml-2 rounded-full border px-3 py-0.5 text-base ${ch.color}`}>
                      {ch.icon} {ch.label}
                    </span>
                  </div>
                  <p className="text-2xl leading-snug">{m.text}</p>
                </div>
              </motion.div>
            );
          })}
        </AnimatePresence>
        <AnimatePresence>
          {typing.slice(0, 2).map(([id, a]) => (
            <motion.div
              key={`typing-${id}`}
              initial={{ opacity: 0, y: 20 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0 }}
              className="flex items-center gap-4"
            >
              <CommsAvatar id={id} name={a.def.name} size="md" />
              <div className="flex items-center gap-3 rounded-full border border-slate-700 bg-slate-900 px-5 py-3 text-xl text-slate-400">
                <span>{a.def.name} pisze</span>
                <span className="flex gap-1">
                  {[0, 1, 2].map((d) => (
                    <motion.span
                      key={d}
                      className="h-2.5 w-2.5 rounded-full bg-slate-400"
                      animate={{ opacity: [0.2, 1, 0.2], y: [0, -4, 0] }}
                      transition={{ repeat: Infinity, duration: 1, delay: d * 0.18 }}
                    />
                  ))}
                </span>
              </div>
            </motion.div>
          ))}
        </AnimatePresence>
        <div ref={endRef} />
      </div>
      {state.caption && (
        <div className="mt-6 rounded-2xl bg-black/50 px-8 py-4 text-center text-3xl text-slate-100">{state.caption}</div>
      )}
    </div>
  );
}
