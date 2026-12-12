import { aiDisclosureText, applyAiDisclosure, isAiDisclosureEnabled, type DisclosureChannel } from '../compliance/ai-disclosure.js';
import type { ChannelAdapter, ChannelMessage, PreparedMessage } from './adapter.js';

type Env = Record<string, string | undefined>;

/**
 * Dekorator adaptera: dla kanalow voice i chat dopisuje ujawnienie AI do tresci w prepare().
 * Inne rodzaje kanalow i wylaczona flaga: adapter bez zmian (ta sama instancja).
 * Zachowuje wlasciwosci adaptera (prototyp), nadpisuje tylko prepare.
 */
export function withAiDisclosure<T extends ChannelAdapter>(adapter: T, env: Env): T {
  if (!isAiDisclosureEnabled(env)) return adapter;
  if (adapter.kind !== 'voice' && adapter.kind !== 'chat') return adapter;
  const channel: DisclosureChannel = adapter.kind;
  const wrapped = Object.create(adapter) as T;
  const inner = adapter.prepare.bind(adapter) as (m: ChannelMessage) => Promise<PreparedMessage>;
  wrapped.prepare = async (msg: ChannelMessage): Promise<PreparedMessage> => {
    const p = await inner(msg);
    return { ...p, payload: applyAiDisclosure(p.payload, aiDisclosureText(env, channel)) };
  };
  return wrapped;
}
