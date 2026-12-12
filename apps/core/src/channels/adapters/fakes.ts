import type { ValidationResult } from '../adapter.js';
import { isNonEmptyString, SandboxChannelAdapter, type RecordedOutcome } from './sandbox.js';

const ok: ValidationResult = { ok: true };
const bad = (reasonCode: string): ValidationResult => ({ ok: false, reasonCode });

export interface FakeAdapterOptions {
  recording?: readonly RecordedOutcome[];
  code?: string;
}

// SMS: tresc tekstowa do 670 znakow (4 segmenty).
export function createSmsSandbox(o: FakeAdapterOptions = {}): SandboxChannelAdapter {
  return new SandboxChannelAdapter({
    code: o.code ?? 'sms',
    kind: 'sms',
    recording: o.recording,
    validateBody: (b) => (isNonEmptyString(b, 670) ? ok : bad('sms_body_invalid')),
  });
}

// Komunikator: { text } lub sam tekst, do 4000 znakow.
export function createChatSandbox(o: FakeAdapterOptions = {}): SandboxChannelAdapter {
  return new SandboxChannelAdapter({
    code: o.code ?? 'chat',
    kind: 'chat',
    recording: o.recording,
    validateBody: (b) => {
      const text = typeof b === 'object' && b !== null ? (b as { text?: unknown }).text : b;
      return isNonEmptyString(text, 4000) ? ok : bad('chat_text_invalid');
    },
  });
}

// Telefon: { script, maxSeconds? } skrypt rozmowy, limit 30-1800 s.
export function createVoiceSandbox(o: FakeAdapterOptions = {}): SandboxChannelAdapter {
  return new SandboxChannelAdapter({
    code: o.code ?? 'voice',
    kind: 'voice',
    recording: o.recording,
    validateBody: (b) => {
      if (typeof b !== 'object' || b === null) return bad('voice_body_invalid');
      const { script, maxSeconds } = b as { script?: unknown; maxSeconds?: unknown };
      if (!isNonEmptyString(script, 4000)) return bad('voice_script_invalid');
      if (maxSeconds !== undefined && !(typeof maxSeconds === 'number' && maxSeconds >= 30 && maxSeconds <= 1800)) {
        return bad('voice_duration_invalid');
      }
      return ok;
    },
  });
}

// Formularz web: { fields: { nazwa: wartosc } }, 1-50 pol tekstowych.
export function createWebformSandbox(o: FakeAdapterOptions = {}): SandboxChannelAdapter {
  return new SandboxChannelAdapter({
    code: o.code ?? 'webform',
    kind: 'webhook',
    recording: o.recording,
    validateBody: (b) => {
      if (typeof b !== 'object' || b === null) return bad('webform_body_invalid');
      const fields = (b as { fields?: unknown }).fields;
      if (typeof fields !== 'object' || fields === null || Array.isArray(fields)) return bad('webform_fields_invalid');
      const entries = Object.entries(fields as Record<string, unknown>);
      if (entries.length < 1 || entries.length > 50) return bad('webform_fields_invalid');
      return entries.every(([k, v]) => /^[a-z0-9_]{1,64}$/.test(k) && typeof v === 'string' && v.length <= 2000)
        ? ok
        : bad('webform_fields_invalid');
    },
  });
}
