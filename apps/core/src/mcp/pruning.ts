import { createError, type ActionableError, type SkillManifest } from '@acos/contracts';

// M2-T10: Tool Pruning. Agent widzi tylko to, co wymienia jego karta stanowiskowa (manifest skilli).
// Fail closed: brak karty lub brak pola = brak dostępu. Zasoby MCP są wyłącznie do odczytu.

/** Narzędzia, których wewnętrzny MCP nigdy nie wystawia (design §9, M0-T17). */
export const FORBIDDEN_TOOL_NAMES = ['execute_safe_sql', 'vault_fetch_secret', 'publish_event'] as const;

export interface ToolAccess {
  tools: ReadonlySet<string>;
  resources: ReadonlySet<string>;
  prompts: ReadonlySet<string>;
}

/** Źródło dostępu odpytywane przy KAŻDYM żądaniu, więc zmiana karty działa bez restartu. */
export interface ToolAccessSource {
  access(agentId: string): Promise<ToolAccess>;
}

export interface CatalogResource {
  uri: string;
  name: string;
  version: string;
  text: string;
}
export interface CatalogPrompt {
  name: string;
  version: string;
  description: string;
  text: string;
}
/** Wersjonowany katalog zasobów i promptów (rejestr skilli). */
export interface McpCatalog {
  resources: CatalogResource[];
  prompts: CatalogPrompt[];
}

export function pruneNames(names: readonly string[], allowed: ReadonlySet<string>): string[] {
  return names.filter((n) => allowed.has(n));
}

export const EMPTY_CATALOG: McpCatalog = { resources: [], prompts: [] };

export const EMPTY_ACCESS: ToolAccess = { tools: new Set(), resources: new Set(), prompts: new Set() };

/** Suma uprawnień ze wszystkich manifestów skilli agenta; zakazane narzędzia są zawsze odfiltrowane. */
export function toolAccessFromManifests(manifests: readonly SkillManifest[]): ToolAccess {
  const forbidden = new Set<string>(FORBIDDEN_TOOL_NAMES);
  const tools = new Set<string>();
  const resources = new Set<string>();
  const prompts = new Set<string>();
  for (const m of manifests) {
    for (const t of m.tools ?? []) if (!forbidden.has(t)) tools.add(t);
    for (const r of m.mcp_resources ?? []) resources.add(r);
    for (const p of m.mcp_prompts ?? []) prompts.add(p);
  }
  return { tools, resources, prompts };
}

/** Actionable Error dla próby użycia czegoś spoza karty stanowiskowej. */
export function notInCardError(kind: 'narzędzie' | 'zasób' | 'prompt', name: string, correlationId: string): ActionableError {
  return createError({
    code: 'FORBIDDEN',
    message: `${kind} ${name} nie należy do karty stanowiskowej agenta. Poproś administratora o dodanie go do manifestu skilla.`,
    correlation_id: correlationId,
  });
}
