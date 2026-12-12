import { createHash } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parse } from 'yaml';
import { z } from 'zod';
import type { ProcessDefinition } from '../process/engine.js';

// Katalog procesow z processes/*.yaml (tylko do odczytu). Kroki approval nie tworza zadan: bramke czlowieka
// obsluguje inbox. Nazwa agenta w YAML mapowana jest na stabilny UUID (nazwa -> uuid), dopoki nie ma rejestru nazw.

const Step = z.union([
  z.object({ id: z.string(), kind: z.literal('assign_task'), agent: z.string(), task_type: z.string() }).passthrough(),
  z.object({ id: z.string(), kind: z.literal('approval') }).passthrough(),
]);
const ProcessFile = z
  .object({ id: z.string().uuid(), name: z.string().min(1), trigger: z.object({ event_type: z.string() }).passthrough(), steps: z.array(Step).min(1) })
  .passthrough();

export interface CatalogEntry {
  definition: ProcessDefinition;
  taskSteps: { agentName: string; agentId: string; taskType: string }[];
  /** Proces ma krok approval (bramka czlowieka): domyslnie poza pula serwisowa (P1-F). */
  hasApproval: boolean;
}

export function agentIdFromName(name: string): string {
  const h = createHash('sha1').update(`acos-agent:${name}`).digest('hex');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-5${h.slice(13, 16)}-8${h.slice(17, 20)}-${h.slice(20, 32)}`;
}

export class ProcessCatalog {
  private readonly entries = new Map<string, CatalogEntry>();

  /** Pliki o niepoprawnym ksztalcie sa pomijane (proces niedostepny = NOT_FOUND, fail closed). */
  static fromYaml(docs: string[]): ProcessCatalog {
    const c = new ProcessCatalog();
    for (const d of docs) {
      let raw: unknown;
      try {
        raw = parse(d);
      } catch {
        continue;
      }
      const p = ProcessFile.safeParse(raw);
      if (!p.success) continue;
      const taskSteps = p.data.steps.flatMap((s) =>
        s.kind === 'assign_task' ? [{ agentName: s.agent, agentId: agentIdFromName(s.agent), taskType: s.task_type }] : [],
      );
      c.entries.set(p.data.name, {
        definition: {
          id: p.data.id,
          name: p.data.name,
          dsl: {
            trigger: { event_type: p.data.trigger.event_type },
            steps: taskSteps.map((t) => ({ kind: 'assign_task' as const, agent_id: t.agentId, task_type: t.taskType })),
          },
        },
        taskSteps,
        hasApproval: p.data.steps.some((s) => s.kind === 'approval'),
      });
    }
    return c;
  }

  static fromDir(dir: string): ProcessCatalog {
    let files: string[] = [];
    try {
      files = readdirSync(dir).filter((f) => f.endsWith('.yaml')).sort();
    } catch {
      return new ProcessCatalog();
    }
    return ProcessCatalog.fromYaml(files.map((f) => readFileSync(join(dir, f), 'utf8')));
  }

  get(name: string): CatalogEntry | undefined {
    return this.entries.get(name);
  }
  /** Procesy bez krokow approval: domyslna allowlista puli agenta serwisowego. */
  poolDefaultNames(): string[] {
    return this.names().filter((n) => this.entries.get(n)?.hasApproval === false);
  }
  names(): string[] {
    return [...this.entries.keys()].sort();
  }
}
