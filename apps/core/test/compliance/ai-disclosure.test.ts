import { describe, expect, it } from 'vitest';
import { withAiDisclosure } from '../../src/channels/ai-disclosure.js';
import { createDefaultChannelRegistry } from '../../src/channels/default-registry.js';
import { AI_DISCLOSURE_DEFAULT_TEXT, aiDisclosureText, applyAiDisclosure, isAiDisclosureEnabled } from '../../src/compliance/ai-disclosure.js';

const ON = { ACOS_AI_DISCLOSURE_ENABLED: '1' };

describe('ujawnienie AI w telefonii i czacie', () => {
  it('flaga domyslnie wylaczona; wlacza tylko "1"', () => {
    expect(isAiDisclosureEnabled({})).toBe(false);
    expect(isAiDisclosureEnabled({ ACOS_AI_DISCLOSURE_ENABLED: 'true' })).toBe(false);
    expect(isAiDisclosureEnabled(ON)).toBe(true);
  });

  it('tekst: domyslny PL, konfigurowalny per kanal, zla dlugosc wraca do domyslnego', () => {
    expect(aiDisclosureText({}, 'voice')).toBe(AI_DISCLOSURE_DEFAULT_TEXT.voice);
    expect(aiDisclosureText({ ACOS_AI_DISCLOSURE_TEXT_CHAT: '  Jestem botem AI.  ' }, 'chat')).toBe('Jestem botem AI.');
    expect(aiDisclosureText({ ACOS_AI_DISCLOSURE_TEXT_CHAT: 'x'.repeat(501) }, 'chat')).toBe(AI_DISCLOSURE_DEFAULT_TEXT.chat);
    expect(aiDisclosureText({ ACOS_AI_DISCLOSURE_TEXT_VOICE: '   ' }, 'voice')).toBe(AI_DISCLOSURE_DEFAULT_TEXT.voice);
  });

  it('applyAiDisclosure: tekst z prefiksem (idempotentnie), obiekt z polem, inne typy opakowane', () => {
    expect(applyAiDisclosure('Czesc', 'AI')).toBe('AI\n\nCzesc');
    expect(applyAiDisclosure('AI\n\nCzesc', 'AI')).toBe('AI\n\nCzesc');
    expect(applyAiDisclosure({ script: 's' }, 'AI')).toEqual({ script: 's', ai_disclosure: 'AI', ai_disclosure_at: 'start' });
    expect(applyAiDisclosure(42, 'AI')).toEqual({ ai_disclosure: 'AI', ai_disclosure_at: 'start', content: 42 });
  });

  it('rejestr z flaga: voice i chat dostaja ujawnienie, email i sms nie', async () => {
    const r = createDefaultChannelRegistry(ON);
    const chat = await r.get('chat')?.prepare({ recipientRef: 'r1', body: 'Witaj' });
    expect(chat?.payload).toBe(`${AI_DISCLOSURE_DEFAULT_TEXT.chat}\n\nWitaj`);
    const phone = await r.get('phone')?.prepare({ recipientRef: 'r1', body: { text: 'Dzwonie' } });
    expect(phone?.payload).toMatchObject({ text: 'Dzwonie', ai_disclosure: AI_DISCLOSURE_DEFAULT_TEXT.voice, ai_disclosure_at: 'start' });
    expect((await r.get('email')?.prepare({ recipientRef: 'r1', body: 'a' }))?.payload).toBe('a');
    expect((await r.get('sms')?.prepare({ recipientRef: 'r1', body: 'a' }))?.payload).toBe('a');
  });

  it('rejestr bez flagi: tresc bez zmian, ta sama instancja adaptera', async () => {
    const r = createDefaultChannelRegistry({});
    expect((await r.get('chat')?.prepare({ recipientRef: 'r1', body: 'Witaj' }))?.payload).toBe('Witaj');
    const a = createDefaultChannelRegistry({}).get('chat');
    expect(a && withAiDisclosure(a, {})).toBe(a);
  });

  it('wlasny tekst z env trafia do tresci i zachowuje code/kind adaptera', async () => {
    const r = createDefaultChannelRegistry({ ...ON, ACOS_AI_DISCLOSURE_TEXT_CHAT: 'Bot AI.' });
    const chat = r.get('chat');
    expect(chat?.code).toBe('chat');
    expect(chat?.kind).toBe('chat');
    expect((await chat?.prepare({ recipientRef: 'r1', body: 'x' }))?.payload).toBe('Bot AI.\n\nx');
  });
});
