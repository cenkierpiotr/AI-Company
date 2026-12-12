// W2: narzedzia MCP tylko do odczytu, znajace moduly domenowe z rejestru flag (apps/core module-flags).
// Brak zapisu: kazde narzedzie jest readOnly, a dane zwraca wylacznie przez wstrzykniete czytniki (porty), nie przez baze.
import type { AclEntry } from '@acos/core/acl/filter';
import { MODULE_FLAGS, isFlagOn, type ModuleFlagSpec } from '@acos/core/module-flags';
import type { McpResultItem, McpToolDefinition } from './index.js';

type Env = Record<string, string | undefined>;

/** Czytnik modulu: zwraca wiersze z ACL zrodla (filtrowane przez brame MCP). */
export interface DomainReader {
  query(args: { resource: string | undefined; limit: number }): Promise<McpResultItem[]>;
}

export interface DomainToolsDeps {
  env: Env;
  /** Czytniki per id modulu; modul bez czytnika zwraca informacje o braku. */
  readers?: Readonly<Record<string, DomainReader>>;
  /** ACL metadanych modulow (lista modulow, komunikaty o stanie). */
  metaAcl: AclEntry[];
  modules?: readonly ModuleFlagSpec[];
}

const MAX_LIMIT = 50;

export function createDomainTools(deps: DomainToolsDeps): McpToolDefinition[] {
  const modules = deps.modules ?? MODULE_FLAGS;
  const enabled = (m: ModuleFlagSpec): boolean => isFlagOn(deps.env, m.flag, ...m.aliases);
  const meta = (text: string): McpResultItem => ({ text, acl: deps.metaAcl });

  const listModules: McpToolDefinition = {
    name: 'domain_list_modules',
    description: 'Lista modulow domenowych z oficjalna flaga ENV, aliasami, prefiksem trasy i stanem wlaczenia. Tylko odczyt.',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
    readOnly: true,
    handler: async () =>
      modules.map((m) =>
        meta(`modul ${m.id}: flaga ${m.flag}${m.aliases.length ? ` (aliasy: ${m.aliases.join(', ')})` : ''}, trasa /api/v1/${m.routePrefix}, ${enabled(m) ? 'wlaczony' : 'wylaczony'}`),
      ),
  };

  const query: McpToolDefinition = {
    name: 'domain_query',
    description: 'Odczyt danych z wlaczonego modulu domenowego z rejestru (np. crm, legal). Limit do 50 wierszy; wynik filtrowany ACL. Tylko odczyt.',
    inputSchema: {
      type: 'object',
      properties: {
        module: { type: 'string', enum: modules.map((m) => m.id) },
        resource: { type: 'string', maxLength: 64 },
        limit: { type: 'integer', minimum: 1, maximum: MAX_LIMIT },
      },
      required: ['module'],
      additionalProperties: false,
    },
    readOnly: true,
    handler: async (args) => {
      const id = String(args['module']);
      const m = modules.find((x) => x.id === id);
      if (m === undefined) return [meta(`Nieznany modul "${id}".`)];
      if (!enabled(m)) return [meta(`Modul ${m.id} jest wylaczony (flaga ${m.flag}).`)];
      const reader = deps.readers?.[m.id];
      if (reader === undefined) return [meta(`Modul ${m.id} nie udostepnia czytnika MCP.`)];
      const limit = typeof args['limit'] === 'number' ? Math.min(args['limit'], MAX_LIMIT) : 20;
      const resource = typeof args['resource'] === 'string' ? args['resource'] : undefined;
      return (await reader.query({ resource, limit })).slice(0, limit);
    },
  };

  return [listModules, query];
}
