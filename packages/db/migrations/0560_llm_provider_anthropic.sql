-- Audyt v3 (P1-5): dostawca anthropic przechodzi przez brame LLM rdzenia (llm_calls, budzet, DPA).
ALTER TABLE llm_calls DROP CONSTRAINT llm_calls_provider_check;
ALTER TABLE llm_calls ADD CONSTRAINT llm_calls_provider_check CHECK (provider IN ('codix', 'gemini', 'ollama', 'anthropic'));
ALTER TABLE ai_systems DROP CONSTRAINT ai_systems_provider_check;
ALTER TABLE ai_systems ADD CONSTRAINT ai_systems_provider_check CHECK (provider IN ('codix', 'gemini', 'ollama', 'anthropic'));
