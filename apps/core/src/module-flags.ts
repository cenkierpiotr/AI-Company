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

// Z1: flagi konektorow IN/OUT (plan konektory-in-out). Wszystkie domyslnie wylaczone, wlacza tylko dokladnie "1".
// Zrodlem prawdy o kluczu, kierunku i trybach jest manifest pakietu; test apps/core/test/connectors/manifest.test.ts
// pilnuje zgodnosci tej tabeli z manifestami (flaga w manifescie === flaga tutaj).
export const CONNECTOR_FLAG_BY_PACKAGE: Readonly<Record<string, string>> = {
  '@acos/connector-bank-draft': 'ACOS_BANK_DRAFT_ENABLED',
  '@acos/connector-bank-exec': 'ACOS_BANK_EXEC_ENABLED',
  '@acos/connector-bank-statements': 'ACOS_BANK_STATEMENTS_ENABLED',
  '@acos/connector-calendar': 'ACOS_CALENDAR_ENABLED',
  '@acos/connector-carrier-dhl-ups': 'ACOS_CARRIER_DHLUPS_ENABLED',
  '@acos/connector-carrier-dpd-gls': 'ACOS_CARRIER_DPDGLS_ENABLED',
  '@acos/connector-carrier-inpost': 'ACOS_CARRIER_INPOST_ENABLED',
  '@acos/connector-crm-saas': 'ACOS_CRM_SAAS_ENABLED',
  '@acos/connector-edeklaracje': 'ACOS_EDEKLARACJE_ENABLED',
  '@acos/erp-adapter': 'ACOS_ERP_READ_ENABLED',
  '@acos/connector-erp-extra': 'ACOS_ERP_EXTRA_ENABLED',
  '@acos/connector-esign': 'ACOS_ESIGN_ENABLED',
  '@acos/connector-gus': 'ACOS_GUS_ENABLED',
  '@acos/connector-helpdesk-saas': 'ACOS_HELPDESK_SAAS_ENABLED',
  '@acos/connector-imap-in': 'ACOS_IMAP_IN_ENABLED',
  '@acos/connector-jpk': 'ACOS_JPK_ENABLED',
  '@acos/connector-ksef-write': 'ACOS_KSEF_WRITE_ENABLED',
  '@acos/connector-payments-pl': 'ACOS_PAYMENTS_PL_ENABLED',
  '@acos/connector-payments-stripe': 'ACOS_PAYMENTS_STRIPE_ENABLED',
  '@acos/connector-publish': 'ACOS_PUBLISH_ENABLED',
  '@acos/connector-registries': 'ACOS_REGISTRIES_ENABLED',
  '@acos/connector-shop-market': 'ACOS_SHOP_MARKET_ENABLED',
  '@acos/connector-shop-oss': 'ACOS_SHOP_OSS_ENABLED',
  '@acos/connector-storage-ext': 'ACOS_STORAGE_EXT_ENABLED',
  '@acos/connector-vies': 'ACOS_VIES_ENABLED',
  '@acos/connector-whitelist': 'ACOS_WHITELIST_ENABLED',
  '@acos/connector-zus': 'ACOS_ZUS_ENABLED',
  '@acos/connector-carrier': 'ACOS_CARRIER_ENABLED',
  '@acos/email-out': 'ACOS_EMAIL_OUT_ENABLED',
  '@acos/ksef-read': 'ACOS_KSEF_READ_ENABLED',
  '@acos/po-wz-import': 'ACOS_PO_WZ_IMPORT_ENABLED',
  '@acos/connector-saas': 'ACOS_SAAS_ENABLED',
};

/** Konektory wbudowane w core (kanaly): SMS (K20) i komunikatory (K21). */
export const CORE_CONNECTOR_FLAGS: readonly string[] = ['ACOS_SMS_GATEWAY_ENABLED', 'ACOS_MESSENGERS_ENABLED'];

/** Wszystkie flagi konektorow (pakiety + kanaly core), bez flagi infrastruktury webhookow. */
export const CONNECTOR_FLAGS: readonly string[] = [...Object.values(CONNECTOR_FLAG_BY_PACKAGE), ...CORE_CONNECTOR_FLAGS];

export const isConnectorFlagOn = (env: Env, flag: string): boolean => env[flag] === '1';
