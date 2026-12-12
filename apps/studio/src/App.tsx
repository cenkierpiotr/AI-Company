import { scenarios } from './scenarios';
import { usePlayer } from './engine/usePlayer';
import OfficeView from './views/OfficeView';
import CommsView from './views/CommsView';
import WorkView from './views/WorkView';

const SPEEDS = [0.5, 1, 2, 4];
const ZOOM = 0.6;

export default function App() {
  const p = usePlayer({ scenarios });

  if (!p.scenario || !p.state) {
    return <div className="p-8 text-slate-300">Brak scenariusza do odtworzenia.</div>;
  }
  const pct = Math.min(100, (p.nowMs / p.scenario.durationMs) * 100);

  return (
    <div className="flex h-full flex-col bg-slate-950 text-slate-200">
      <header className="flex items-center gap-4 border-b border-slate-800 px-4 py-2">
        <h1 className="text-base font-semibold">AI Company OS Studio</h1>
        <span className="text-sm text-slate-400">{p.scenario.title}</span>
        <div className="ml-auto flex items-center gap-2">
          <button className="rounded bg-slate-800 px-3 py-1 text-sm hover:bg-slate-700" onClick={p.playing ? p.pause : p.play}>
            {p.playing ? 'Pauza' : 'Odtwórz'}
          </button>
          <button className="rounded bg-slate-800 px-3 py-1 text-sm hover:bg-slate-700" onClick={p.restart}>
            Od początku
          </button>
          <label className="text-sm text-slate-400">
            Prędkość{' '}
            <select
              className="rounded bg-slate-800 px-2 py-1 text-slate-200"
              value={p.speed}
              onChange={(e) => p.setSpeed(Number(e.target.value))}
            >
              {SPEEDS.map((s) => (
                <option key={s} value={s}>
                  {s}x
                </option>
              ))}
            </select>
          </label>
        </div>
      </header>
      <div className="h-1 bg-slate-900">
        <div className="h-1 bg-emerald-500" style={{ width: `${pct}%` }} />
      </div>
      <main className="grid min-h-0 flex-1 grid-cols-[1.25fr_1fr_1fr] divide-x divide-slate-800">
        <section aria-label="Biuro" className="min-h-0 overflow-auto">
          <div style={{ zoom: ZOOM, height: `${100 / ZOOM}%` }}>
            <OfficeView state={p.state} />
          </div>
        </section>
        <section aria-label="Komunikacja" className="min-h-0 overflow-auto">
          <div style={{ zoom: ZOOM, height: `${100 / ZOOM}%` }}>
            <CommsView state={p.state} />
          </div>
        </section>
        <section aria-label="Praca" className="min-h-0 overflow-auto">
          <div style={{ zoom: ZOOM, height: `${100 / ZOOM}%` }}>
            <WorkView state={p.state} />
          </div>
        </section>
      </main>
    </div>
  );
}
