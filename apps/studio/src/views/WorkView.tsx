import { Avatar } from '../avatar/Avatar';
import { AnimatePresence, motion } from 'framer-motion';
import type { StudioState } from '../engine/types';

const METRIC_LABEL: Record<string, string> = {
  faktury: 'Faktury',
  dopasowane: 'Dopasowane',
  wyjatki: 'Wyjątki',
  oferty: 'Oferty',
  zamowienia: 'Zamówienia',
  wiadomosci: 'Wiadomości',
  kroki: 'Kroki narzędzi',
};

function Metric({ k, v }: { k: string; v: number }) {
  return (
    <div className="rounded-2xl border border-slate-800 bg-slate-900 px-6 py-4">
      <div className="text-lg text-slate-400">{METRIC_LABEL[k] ?? k}</div>
      <motion.div
        key={v}
        initial={{ scale: 1.35, color: '#67e8f9' }}
        animate={{ scale: 1, color: '#f1f5f9' }}
        className="text-5xl font-semibold tabular-nums"
      >
        {v}
      </motion.div>
    </div>
  );
}

export default function WorkView({ state }: { state: StudioState }) {
  const draft = state.draft;
  const agentId = draft?.agent ?? [...state.tools].reverse()[0]?.agent ?? Object.keys(state.agents)[0] ?? '';
  const agent = state.agents[agentId];
  const tools = state.tools.filter((t) => !agentId || t.agent === agentId).slice(-6);
  const lastApproval = state.approvals[state.approvals.length - 1];
  const draftDone = draft ? draft.shown.length >= draft.full.length : false;
  const waiting = agent?.status === 'waiting_human' || (draftDone && !lastApproval);
  const metrics = Object.entries(state.metrics);
  const statusLabel =
    agent?.status === 'working' ? 'Pracuje'
    : agent?.status === 'thinking' ? 'Analizuje'
    : waiting ? 'Czeka na człowieka'
    : agent?.status === 'done' ? 'Gotowe'
    : 'Czuwa';

  return (
    <div className="flex h-full w-full flex-col bg-slate-950 p-10 text-slate-100">
      <header className="mb-6 flex items-center gap-5">
        <Avatar id={agent?.def.id ?? 'agent'} name={agent?.def.name ?? 'Agent'} kind="ai" size="lg" />
        <div>
          <h2 className="text-4xl font-semibold">{agent?.def.name ?? 'Agent'}</h2>
          <p className="text-xl text-slate-400">{agent?.note ?? 'Gotowy do pracy'}</p>
        </div>
        <span className="ml-auto rounded-full border border-slate-700 px-5 py-2 text-xl text-slate-300">{statusLabel}</span>
      </header>

      <div className="grid min-h-0 flex-1 grid-cols-1 grid-rows-[1fr_1fr] gap-6">
        <section className="flex min-h-0 flex-col">
          <h3 className="mb-4 text-2xl text-slate-400">Oś kroków narzędzi</h3>
          <div className="relative flex flex-1 flex-col justify-end gap-4 overflow-hidden border-l-2 border-slate-800 pl-8">
            <AnimatePresence initial={false}>
              {tools.map((t) => {
                const done = state.now >= t.t + t.durationMs;
                return (
                  <motion.div
                    key={`${t.t}-${t.tool}`}
                    layout
                    initial={{ opacity: 0, x: -40 }}
                    animate={{ opacity: 1, x: 0 }}
                    className="relative rounded-2xl border border-slate-800 bg-slate-900 p-5"
                  >
                    <span className="absolute -left-[46px] top-6 flex h-7 w-7 items-center justify-center rounded-full bg-slate-950 ring-2 ring-slate-700">
                      {done ? (
                        <motion.span initial={{ scale: 0 }} animate={{ scale: 1 }} className="text-emerald-400">
                          ✓
                        </motion.span>
                      ) : (
                        <motion.span
                          className="block h-4 w-4 rounded-full border-2 border-cyan-400 border-t-transparent"
                          animate={{ rotate: 360 }}
                          transition={{ repeat: Infinity, ease: 'linear', duration: 0.8 }}
                        />
                      )}
                    </span>
                    <div className="flex items-center justify-between">
                      <code className="text-2xl font-semibold text-cyan-300">{t.tool}</code>
                      <span className="text-lg tabular-nums text-slate-500">{done ? 'gotowe' : '...'}</span>
                    </div>
                    <div className="mt-1 truncate text-lg text-slate-400">({t.args})</div>
                    {done && t.result && (
                      <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} className="mt-2 text-xl text-emerald-300">
                        → {t.result}
                      </motion.div>
                    )}
                  </motion.div>
                );
              })}
            </AnimatePresence>
          </div>
        </section>

        <section className="flex min-h-0 flex-col">
          <h3 className="mb-4 text-2xl text-slate-400">Szkic dokumentu</h3>
          <div className="relative flex-1 overflow-hidden rounded-3xl border border-slate-800 bg-slate-900 p-8">
            {draft ? (
              <>
                <h4 className="mb-4 text-3xl font-semibold">{draft.title}</h4>
                <p className="whitespace-pre-wrap text-2xl leading-relaxed text-slate-200">
                  {draft.shown}
                  {!draftDone && (
                    <motion.span
                      className="ml-0.5 inline-block h-7 w-[3px] translate-y-1 bg-cyan-300"
                      animate={{ opacity: [1, 0, 1] }}
                      transition={{ repeat: Infinity, duration: 0.9 }}
                    />
                  )}
                </p>
              </>
            ) : (
              <p className="text-2xl text-slate-600">Agent zbiera dane. Szkic pojawi się tutaj.</p>
            )}
            <AnimatePresence>
              {lastApproval && (
                <motion.div
                  key={lastApproval.decision}
                  initial={{ scale: 3, opacity: 0, rotate: -20 }}
                  animate={{ scale: 1, opacity: 1, rotate: -8 }}
                  transition={{ type: 'spring', stiffness: 300, damping: 18 }}
                  className={`absolute bottom-10 right-10 rounded-2xl border-4 px-8 py-3 text-5xl font-extrabold uppercase tracking-widest ${
                    lastApproval.decision === 'approved' ? 'border-emerald-400 text-emerald-400' : 'border-rose-500 text-rose-500'
                  }`}
                >
                  {lastApproval.decision === 'approved' ? 'Zatwierdzono' : 'Odrzucono'}
                </motion.div>
              )}
            </AnimatePresence>
          </div>
          <div className="mt-4 flex items-center gap-4 rounded-2xl border border-slate-800 bg-slate-900 px-6 py-4 text-2xl">
            {lastApproval ? (
              <span className="text-slate-300">
                {lastApproval.human}: {lastApproval.decision === 'approved' ? 'zatwierdza' : 'odrzuca'}
                {lastApproval.note ? `. ${lastApproval.note}` : ''}
              </span>
            ) : waiting ? (
              <>
                <motion.span
                  className="h-3 w-3 rounded-full bg-amber-400"
                  animate={{ opacity: [1, 0.2, 1] }}
                  transition={{ repeat: Infinity, duration: 1 }}
                />
                <span className="text-amber-300">Oczekiwanie na zatwierdzenie przez człowieka</span>
              </>
            ) : (
              <span className="text-slate-500">Zatwierdzenie człowieka będzie wymagane po zakończeniu szkicu</span>
            )}
          </div>
        </section>
      </div>

      <div className="mt-6 grid grid-cols-4 gap-4">
        {metrics.slice(0, 4).map(([k, v]) => (
          <Metric key={k} k={k} v={v} />
        ))}
      </div>
      {state.caption && (
        <div className="mt-6 rounded-2xl bg-black/50 px-8 py-4 text-center text-3xl text-slate-100">{state.caption}</div>
      )}
    </div>
  );
}
