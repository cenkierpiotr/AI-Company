import { PersonChip, smartCell } from '../ui/ModuleFrame';
import { deriveColumns, type Column, type ModuleViewState } from '../module-ui/model';
import { ModuleShell, ModuleState } from '../module-ui/ModuleShell';
import { ModuleTable } from '../module-ui/ModuleTable';
import type { ScreenDef } from './screens';

export interface ModuleScreenProps {
  screen: ScreenDef;
  /** Stany sekcji w kolejności screen.sections. */
  states: readonly ModuleViewState[];
}

const PERSONA_COLUMNS: readonly Column[] = [
  { key: 'name', label: 'Persona' },
  { key: 'jobTitle', label: 'Stanowisko' },
  { key: 'department', label: 'Dział' },
  { key: 'autonomyLevel', label: 'Autonomia' },
  { key: 'tone', label: 'Ton' },
];

function personaCell(row: Record<string, unknown>, key: string) {
  if (key !== 'name') return smartCell(row, key);
  const id = typeof row['id'] === 'string' ? row['id'] : 'persona';
  const name = typeof row['name'] === 'string' ? row['name'] : id;
  // Pracownik AI: portret z plakietką "AI" (AgentChip).
  return <PersonChip id={id} name={name} kind="ai" size="md" />;
}

export function ModuleScreen({ screen, states }: ModuleScreenProps) {
  return (
    <ModuleShell slug={screen.slug} title={screen.title} description={screen.description}>
      {screen.sections.map((sec, i) => {
        const state: ModuleViewState = states[i] ?? { kind: 'empty' };
        const isPersonas = screen.slug === 'ai-hr' && sec.listKey === 'personas';
        const personaProps = isPersonas ? { renderCell: personaCell } : {};
        return (
          <section key={sec.title} className="mod-card mf-card" aria-label={sec.title} data-state={state.kind}>
            <h2>{sec.title}</h2>
            <ModuleState state={state} emptyText={sec.emptyText}>
              {state.kind === 'ready' ? <ModuleTable caption={sec.title} rows={state.rows} columns={isPersonas ? PERSONA_COLUMNS : deriveColumns(state.rows)} {...personaProps} /> : null}
            </ModuleState>
          </section>
        );
      })}
    </ModuleShell>
  );
}
