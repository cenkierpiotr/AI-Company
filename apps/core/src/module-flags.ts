// Rejestr modułów domenowych i flag `<MODUL>_ENABLED` (ADR-0023). Jedna oficjalna nazwa flagi,
// aliasy ENV działają równolegle (zgodność wsteczna). Szczegóły: docs/operator/nazewnictwo-modulow.md.
type Env = Record<string, string | undefined>;

export interface ModuleFlagSpec {
  /** Identyfikator modułu = katalog w apps/core/src. */
  id: string;
  /** Oficjalna flaga ENV. */
  flag: string;
  /** Aliasy ENV (stare lub skrócone nazwy); każdy włącza moduł tak samo jak flaga oficjalna. */
  aliases: readonly string[];
  /** Segment ścieżki /api/v1/<routePrefix>. */
  routePrefix: string;
}

export const MODULE_FLAGS: readonly ModuleFlagSpec[] = [
  { id: 'crm', flag: 'CRM_ENABLED', aliases: [], routePrefix: 'crm' },
  { id: 'marketing', flag: 'MARKETING_ENABLED', aliases: [], routePrefix: 'marketing' },
  { id: 'legal', flag: 'LEGAL_ENABLED', aliases: [], routePrefix: 'legal' },
  { id: 'collections', flag: 'COLLECTIONS_ENABLED', aliases: [], routePrefix: 'collections' },
  { id: 'knowledge-mgmt', flag: 'KNOWLEDGE_MGMT_ENABLED', aliases: ['KM_ENABLED'], routePrefix: 'km' },
  { id: 'internal-audit', flag: 'INTERNAL_AUDIT_ENABLED', aliases: ['AUDIT_ENABLED'], routePrefix: 'internal-audit' },
  { id: 'bhp-esg', flag: 'BHP_ENABLED', aliases: ['BHP_ESG_ENABLED'], routePrefix: 'bhp' },
  { id: 'investor-relations', flag: 'INVESTOR_RELATIONS_ENABLED', aliases: ['IR_ENABLED'], routePrefix: 'ir' },
  { id: 'pr-comms', flag: 'PR_ENABLED', aliases: ['PR_COMMS_ENABLED'], routePrefix: 'pr' },
  { id: 'r-and-d', flag: 'RND_ENABLED', aliases: ['R_AND_D_ENABLED'], routePrefix: 'rnd' },
  { id: 'industry', flag: 'INDUSTRY_ENABLED', aliases: [], routePrefix: 'industry' },
  { id: 'small-team', flag: 'SMALL_TEAM_ENABLED', aliases: [], routePrefix: 'small-team' },
];

/** Moduł jest włączony tylko przy jawnym `=1` na fladze oficjalnej lub dowolnym aliasie. */
export const isFlagOn = (env: Env, flag: string, ...aliases: string[]): boolean => [flag, ...aliases].some((n) => env[n] === '1');

export const isModuleEnabled = (env: Env, id: string): boolean => {
  const spec = MODULE_FLAGS.find((m) => m.id === id);
  return spec !== undefined && isFlagOn(env, spec.flag, ...spec.aliases);
};
