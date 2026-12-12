import type { AuditSink, Clock } from '@acos/contracts';
import { FEATURE_KEYS, FEATURE_REGISTRY, type FeatureKey, type ParsedFeatureInput } from './features.js';
import type { FeatureSettingsStore } from './feature-store.js';

export interface FeatureView {
  key: FeatureKey;
  title: string;
  description: string;
  fields: Array<{ name: string; label: string; required: boolean; placeholder?: string }>;
  enabled: boolean;
  config: Record<string, unknown>;
  updated_by: string | null;
  updated_at: string | null;
}

/** Port odczytu dla konsumentow (hooki, ops): tylko isEnabled/getConfig. */
export interface FeatureFlags {
  isEnabled(key: FeatureKey): Promise<boolean>;
  getConfig(key: FeatureKey): Promise<Record<string, unknown>>;
}

interface CacheEntry {
  at: number;
  enabled: boolean;
  config: Record<string, unknown>;
}

export class FeatureSettingsService implements FeatureFlags {
  private readonly cache = new Map<FeatureKey, CacheEntry>();

  constructor(
    private readonly store: FeatureSettingsStore,
    private readonly audit: AuditSink,
    private readonly clock: Clock,
    private readonly opts: { ttlMs?: number; nowMs?: () => number } = {},
  ) {}

  private ttl(): number {
    return this.opts.ttlMs ?? 30_000;
  }
  private nowMs(): number {
    return (this.opts.nowMs ?? Date.now)();
  }

  private async load(key: FeatureKey): Promise<CacheEntry> {
    const hit = this.cache.get(key);
    if (hit && this.nowMs() - hit.at < this.ttl()) return hit;
    let row;
    try {
      row = await this.store.get(key);
    } catch {
      // Blad odczytu: fail closed (OFF), bez cache, zeby kolejne wywolanie sprobowalo ponownie.
      return { at: this.nowMs(), enabled: false, config: {} };
    }
    const entry: CacheEntry = { at: this.nowMs(), enabled: row?.enabled === true, config: row?.config ?? {} };
    this.cache.set(key, entry);
    return entry;
  }

  /** Brak wiersza albo blad odczytu = false. */
  async isEnabled(key: FeatureKey): Promise<boolean> {
    return (await this.load(key)).enabled;
  }

  async getConfig(key: FeatureKey): Promise<Record<string, unknown>> {
    return (await this.load(key)).config;
  }

  /** Lista wszystkich znanych kluczy (brak wiersza = OFF, pusta konfiguracja), bez cache. */
  async list(): Promise<FeatureView[]> {
    const rows = new Map((await this.store.list()).map((r) => [r.key, r]));
    return FEATURE_KEYS.map((key) => {
      const spec = FEATURE_REGISTRY[key];
      const r = rows.get(key);
      return {
        key,
        title: spec.title,
        description: spec.description,
        fields: spec.fields,
        enabled: r?.enabled === true,
        config: r?.config ?? {},
        updated_by: r?.updatedBy ?? null,
        updated_at: r?.updatedAt ? r.updatedAt.toISOString() : null,
      };
    });
  }

  /** Zapis z audytem w tej samej transakcji. Konfiguracja (moze zawierac adresy) idzie do audytu jako payload (HMAC), nie jawnie w meta. */
  async set(key: FeatureKey, input: ParsedFeatureInput, actorId: string): Promise<void> {
    const prev = await this.store.get(key);
    await this.store.save({ key, enabled: input.enabled, config: input.config, updatedBy: actorId, at: this.clock.now() }, (tx) =>
      this.audit.append(
        {
          actor: { kind: 'human', id: actorId },
          action: 'settings.feature.changed',
          meta: { target_id: key, enabled: input.enabled, was_active: prev?.enabled === true },
          payload: { key, enabled: input.enabled, config: input.config },
        },
        tx === undefined ? undefined : { tx },
      ),
    );
    this.cache.delete(key);
  }
}
