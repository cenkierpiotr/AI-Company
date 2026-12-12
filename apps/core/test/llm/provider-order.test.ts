import { describe, expect, it } from 'vitest';
import { providersFromEnv } from '../../src/llm/wiring.js';

const base = { LLM_OLLAMA_URL: 'http://o:11434', LLM_CODIX_URL: 'https://c/v1', LLM_CODIX_API_KEY: 'k' };

describe('LLM_PROVIDER_ORDER', () => {
  it('domyslnie Ollama pierwsza', () => {
    expect(providersFromEnv(base).map((p) => p.name)).toEqual(['ollama', 'codix']);
  });
  it('codix,ollama stawia codix pierwszy, Ollama jako fallback', () => {
    expect(providersFromEnv({ ...base, LLM_PROVIDER_ORDER: 'codix, ollama' }).map((p) => p.name)).toEqual(['codix', 'ollama']);
  });
  it('nieznane nazwy ignorowane, niewymienieni na koncu', () => {
    expect(providersFromEnv({ ...base, LLM_PROVIDER_ORDER: 'xyz,codix' }).map((p) => p.name)).toEqual(['codix', 'ollama']);
  });
});
