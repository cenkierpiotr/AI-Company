import type { ChannelKind } from './adapter.js';
import { SandboxChannelAdapter } from './adapters/sandbox.js';
import { withAiDisclosure } from './ai-disclosure.js';
import { selectAdapter, type RealAdapterDecision } from './adapters/real-gate.js';
import type { ChannelAdapter } from './adapter.js';
import { ChannelRegistry } from './registry.js';

// OIC-T12: domyslny rejestr kanalow procesu (piaskownica, zero sieci). Kody dotychczasowej listy ksiazki adresowej
// (email, sms, phone, chat) zostaja zarejestrowane, wiec istniejace kontakty pozostaja poprawne; nowe kanaly = register().
const DEFAULTS: ReadonlyArray<[string, ChannelKind]> = [
  ['email', 'email'],
  ['sms', 'sms'],
  ['phone', 'voice'],
  ['chat', 'chat'],
];

export interface DefaultRegistryOptions {
  /** K20: realna bramka SMS za decyzja (flaga + decisionRef); bez niej kod `sms` zostaje piaskownica. */
  sms?: { decision: RealAdapterDecision | undefined; factory: () => ChannelAdapter };
}

export function createDefaultChannelRegistry(env: Record<string, string | undefined> = {}, opts: DefaultRegistryOptions = {}): ChannelRegistry {
  // Ujawnienie AI (voice/chat) tylko przy ACOS_AI_DISCLOSURE_ENABLED=1; dotyczy tez adapterow telefonii rejestrowanych w tym rejestrze.
  const r = new ChannelRegistry((a) => withAiDisclosure(a, env));
  for (const [code, kind] of DEFAULTS) {
    if (code === 'sms' && opts.sms) r.register(selectAdapter(code, kind, opts.sms.decision, opts.sms.factory));
    else r.register(new SandboxChannelAdapter({ code, kind, validateBody: () => ({ ok: true }) }));
  }
  return r;
}
