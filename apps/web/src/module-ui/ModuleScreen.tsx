import { ModuleShell, ModuleState } from './ModuleShell';
import { ModuleTable } from './ModuleTable';
import type { ModuleSpec, ModuleViewState } from './model';

export function ModuleScreen({ spec, states }: { spec: ModuleSpec; states: Record<string, ModuleViewState> }) {
  return (
    <ModuleShell slug={spec.slug} title={spec.title} description={spec.description}>
      {spec.sections.map((s) => {
        const state: ModuleViewState = states[s.id] ?? { kind: 'empty' };
        return (
          <section key={s.id} className="mod-card mf-card" aria-labelledby={`sec-${s.id}`} data-testid={`section-${s.id}`} data-state={state.kind}>
            <h2 id={`sec-${s.id}`}>{s.title}</h2>
            <ModuleState state={state} emptyText={s.empty}>
              {state.kind === 'ready' ? <ModuleTable caption={`${s.title}: ${state.rows.length} pozycji`} rows={state.rows} /> : null}
            </ModuleState>
          </section>
        );
      })}
    </ModuleShell>
  );
}
