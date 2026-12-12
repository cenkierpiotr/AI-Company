import { z } from 'zod';
import type { ErpAdapter } from './adapter.js';
import { assertReadOnlyAdapter } from './adapter.js';
import { FakeErpAdapter } from './fake.js';
import { ErpAdapterError, type FetchLike } from './http.js';
import { FakturowniaAdapter } from './providers/fakturownia.js';
import { IfirmaAdapter } from './providers/ifirma.js';
import { InfaktAdapter } from './providers/infakt.js';
import { WfirmaAdapter } from './providers/wfirma.js';

// Rejestr adapterow ERP (ADR-0012, D-02). Konfiguracja (env lub instance_settings) NIE zawiera sekretow;
// tokeny wylacznie z env. Wybor: ERP_PROVIDER (domyslnie 'fake').
export const ERP_PROVIDERS = ['fake', 'fakturownia', 'wfirma', 'infakt', 'ifirma'] as const;
export type ErpProviderId = (typeof ERP_PROVIDERS)[number];

export const ErpConfigSchema = z.discriminatedUnion('provider', [
  z.object({ provider: z.literal('fake') }),
  z.object({ provider: z.literal('fakturownia'), subdomain: z.string().regex(/^[a-z0-9][a-z0-9-]{0,62}$/) }),
  z.object({ provider: z.literal('wfirma'), companyId: z.string().regex(/^\d{1,12}$/).optional() }),
  z.object({ provider: z.literal('infakt') }),
  z.object({ provider: z.literal('ifirma'), user: z.string().min(1).max(128) }),
]);
export type ErpConfig = z.infer<typeof ErpConfigSchema>;
export type Env = Record<string, string | undefined>;

export function listErpProviders(): readonly ErpProviderId[] {
  return ERP_PROVIDERS;
}

/** Buduje konfiguracje (bez sekretow) ze zmiennych srodowiskowych. */
export function erpConfigFromEnv(env: Env): ErpConfig {
  const provider = env['ERP_PROVIDER'] ?? 'fake';
  const raw: Record<string, unknown> = { provider };
  if (provider === 'fakturownia') raw['subdomain'] = env['ERP_FAKTUROWNIA_SUBDOMAIN'];
  if (provider === 'wfirma' && env['ERP_WFIRMA_COMPANY_ID']) raw['companyId'] = env['ERP_WFIRMA_COMPANY_ID'];
  if (provider === 'ifirma') raw['user'] = env['ERP_IFIRMA_USER'];
  const parsed = ErpConfigSchema.safeParse(raw);
  if (!parsed.success) throw new ErpAdapterError(`niepoprawna konfiguracja ERP (provider=${provider})`);
  return parsed.data;
}

function secret(env: Env, name: string): string {
  const v = env[name];
  if (!v) throw new ErpAdapterError(`brak zmiennej ${name}`);
  return v;
}

export interface CreateErpAdapterInput { config: unknown; env: Env; fetch: FetchLike; fakeRecording?: unknown }

export function createErpAdapter(input: CreateErpAdapterInput): ErpAdapter {
  const cfg = ErpConfigSchema.parse(input.config);
  const { env, fetch } = input;
  let adapter: ErpAdapter;
  switch (cfg.provider) {
    case 'fake':
      if (input.fakeRecording === undefined) throw new ErpAdapterError('provider fake wymaga nagrania');
      adapter = new FakeErpAdapter(input.fakeRecording);
      break;
    case 'fakturownia':
      adapter = new FakturowniaAdapter({ subdomain: cfg.subdomain, token: secret(env, 'ERP_FAKTUROWNIA_TOKEN'), fetch });
      break;
    case 'wfirma':
      adapter = new WfirmaAdapter({
        accessKey: secret(env, 'ERP_WFIRMA_ACCESS_KEY'),
        secretKey: secret(env, 'ERP_WFIRMA_SECRET_KEY'),
        appKey: secret(env, 'ERP_WFIRMA_APP_KEY'),
        ...(cfg.companyId ? { companyId: cfg.companyId } : {}),
        fetch,
      });
      break;
    case 'infakt':
      adapter = new InfaktAdapter({ apiKey: secret(env, 'ERP_INFAKT_API_KEY'), fetch });
      break;
    case 'ifirma':
      adapter = new IfirmaAdapter({ user: cfg.user, expenseKeyHex: secret(env, 'ERP_IFIRMA_EXPENSE_KEY'), fetch });
      break;
  }
  assertReadOnlyAdapter(adapter);
  return adapter;
}
