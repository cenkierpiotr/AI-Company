// Z1: rejestr manifestow konektorow IN/OUT. Manifesty laduja sie leniwie (dynamiczny import),
// a pakiety konektorow w ogole nie sa importowane, dopoki ich flaga nie jest wlaczona (tylko "1").
import type { ConnectorManifest } from '@acos/connector-sdk';
import { smsGatewayManifest } from '../channels/adapters/sms-manifest.js';
import { messengersManifest } from '../channels/adapters/messengers/manifest.js';

type Env = Record<string, string | undefined>;
type Pick_ = (m: Record<string, unknown>) => ConnectorManifest;

const std: Pick_ = (m) => m['connectorManifest'] as ConnectorManifest;

interface Entry {
  /** Nazwa pakietu workspace (do diagnostyki i testow). */
  pkg: string;
  load: () => Promise<ConnectorManifest>;
}

const fromPkg = (pkg: string, imp: () => Promise<Record<string, unknown>>, pick: Pick_ = std): Entry => ({
  pkg,
  load: async () => pick(await imp()),
});

/** Wszystkie pakiety z packages/connectors/*, ktore eksportuja manifest (carrier, email-out, ksef-read, po-wz-import i saas dodane po audycie). */
const ENTRIES: readonly Entry[] = [
  fromPkg('@acos/connector-bank-draft', () => import('@acos/connector-bank-draft')),
  fromPkg('@acos/connector-bank-exec', () => import('@acos/connector-bank-exec')),
  fromPkg('@acos/connector-bank-statements', () => import('@acos/connector-bank-statements')),
  fromPkg('@acos/connector-calendar', () => import('@acos/connector-calendar')),
  fromPkg('@acos/connector-carrier-dhl-ups', () => import('@acos/connector-carrier-dhl-ups')),
  fromPkg('@acos/connector-carrier-dpd-gls', () => import('@acos/connector-carrier-dpd-gls')),
  fromPkg('@acos/connector-carrier-inpost', () => import('@acos/connector-carrier-inpost')),
  fromPkg('@acos/connector-crm-saas', () => import('@acos/connector-crm-saas')),
  fromPkg('@acos/connector-edeklaracje', () => import('@acos/connector-edeklaracje')),
  fromPkg('@acos/erp-adapter', () => import('@acos/erp-adapter')),
  fromPkg('@acos/connector-erp-extra', () => import('@acos/connector-erp-extra')),
  fromPkg('@acos/connector-esign', () => import('@acos/connector-esign')),
  fromPkg('@acos/connector-gus', () => import('@acos/connector-gus')),
  fromPkg('@acos/connector-helpdesk-saas', () => import('@acos/connector-helpdesk-saas')),
  fromPkg('@acos/connector-imap-in', () => import('@acos/connector-imap-in')),
  fromPkg('@acos/connector-jpk', () => import('@acos/connector-jpk')),
  fromPkg('@acos/connector-ksef-write', () => import('@acos/connector-ksef-write')),
  fromPkg('@acos/connector-payments-pl', () => import('@acos/connector-payments-pl')),
  fromPkg('@acos/connector-payments-stripe', () => import('@acos/connector-payments-stripe')),
  fromPkg('@acos/connector-publish', () => import('@acos/connector-publish')),
  fromPkg('@acos/connector-registries', () => import('@acos/connector-registries')),
  fromPkg('@acos/connector-shop-market', () => import('@acos/connector-shop-market')),
  fromPkg('@acos/connector-shop-oss', () => import('@acos/connector-shop-oss')),
  fromPkg('@acos/connector-storage-ext', () => import('@acos/connector-storage-ext')),
  fromPkg('@acos/connector-vies', () => import('@acos/connector-vies')),
  fromPkg('@acos/connector-whitelist', () => import('@acos/connector-whitelist')),
  fromPkg('@acos/connector-zus', () => import('@acos/connector-zus')),
  fromPkg('@acos/connector-carrier', () => import('@acos/connector-carrier')),
  fromPkg('@acos/email-out', () => import('@acos/email-out')),
  fromPkg('@acos/ksef-read', () => import('@acos/ksef-read')),
  fromPkg('@acos/po-wz-import', () => import('@acos/po-wz-import')),
  fromPkg('@acos/connector-saas', () => import('@acos/connector-saas')),
];

/** Manifesty konektorow wbudowanych w core (kanaly SMS i komunikatory). */
const CORE_MANIFESTS: readonly ConnectorManifest[] = [smsGatewayManifest, messengersManifest];

export function connectorPackages(): string[] {
  return ENTRIES.map((e) => e.pkg);
}

/** Wszystkie manifesty (do testow, macierzy procesow i dokumentacji). Ladowanie leniwe, tylko na zadanie. */
export async function loadConnectorManifests(): Promise<ConnectorManifest[]> {
  const loaded = await Promise.all(ENTRIES.map((e) => e.load()));
  return [...loaded, ...CORE_MANIFESTS];
}

/**
 * Manifesty tylko wlaczonych konektorow (flaga === "1"). Pakiety wylaczonych nie sa importowane.
 * Znane flagi bez pakietu (np. kanaly core) sa zwracane bez ladowania.
 */
export async function loadEnabledConnectorManifests(env: Env): Promise<ConnectorManifest[]> {
  const out: ConnectorManifest[] = [];
  for (const m of CORE_MANIFESTS) if (env[m.flag] === '1') out.push(m);
  // Flage znamy dopiero z manifestu, wiec ladujemy pakiet tylko gdy jego flaga z listy statycznej jest wlaczona.
  const { CONNECTOR_FLAG_BY_PACKAGE } = await import('../module-flags.js');
  for (const e of ENTRIES) {
    const flag = CONNECTOR_FLAG_BY_PACKAGE[e.pkg];
    if (flag && env[flag] === '1') out.push(await e.load());
  }
  return out;
}
