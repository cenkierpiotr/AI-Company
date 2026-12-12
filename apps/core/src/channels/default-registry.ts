import type { ChannelKind } from './adapter.js';
import { SandboxChannelAdapter } from './adapters/sandbox.js';
import { withAiDisclosure } from './ai-disclosure.js';
import { ChannelRegistry } from './registry.js';

// OIC-T12: domyslny rejestr kanalow procesu (piaskownica, zero sieci). Kody dotychczasowej listy ksiazki adresowej
// (email, sms, phone, chat) zostaja zarejestrowane, wiec istniejace kontakty pozostaja poprawne; nowe kanaly = register().
const DEFAULTS: ReadonlyArray<[string, ChannelKind]> = [
  ['email', 'email'],
  ['sms', 'sms'],
  ['phone', 'voice'],
  ['chat', 'chat'],
];

export function createDefaultChannelRegistry(env: Record<string, string | undefined> = {}): ChannelRegistry {
  // Ujawnienie AI (voice/chat) tylko przy ACOS_AI_DISCLOSURE_ENABLED=1; dotyczy tez adapterow telefonii rejestrowanych w tym rejestrze.
  const r = new ChannelRegistry((a) => withAiDisclosure(a, env));
  for (const [code, kind] of DEFAULTS) r.register(new SandboxChannelAdapter({ code, kind, validateBody: () => ({ ok: true }) }));
  return r;
}
