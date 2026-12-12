import { CHANNEL_CODE, type ChannelAdapter } from './adapter.js';

// Rejestr adapterow: jedyne miejsce, w ktorym rdzen dowiaduje sie o kanalach.
export class ChannelRegistry {
  private readonly adapters = new Map<string, ChannelAdapter>();

  /** Opcjonalny dekorator stosowany do kazdego rejestrowanego adaptera (np. ujawnienie AI). */
  constructor(private readonly decorate?: (adapter: ChannelAdapter) => ChannelAdapter) {}

  register(adapter: ChannelAdapter): void {
    if (!CHANNEL_CODE.test(adapter.code)) throw new Error(`Niepoprawny kod kanalu: ${JSON.stringify(adapter.code)}`);
    if (this.adapters.has(adapter.code)) throw new Error(`Kanal "${adapter.code}" jest juz zarejestrowany`);
    this.adapters.set(adapter.code, this.decorate ? this.decorate(adapter) : adapter);
  }

  get(code: string): ChannelAdapter | undefined {
    return this.adapters.get(code);
  }

  has(code: string): boolean {
    return this.adapters.has(code);
  }

  list(): Array<{ code: string; kind: ChannelAdapter['kind'] }> {
    return [...this.adapters.values()].map((a) => ({ code: a.code, kind: a.kind }));
  }
}
