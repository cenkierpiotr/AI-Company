-- Prod (08.12): token serwisowy niesie agents.id, a llm_calls.agent_id wskazywal na people(id), wiec kazde wywolanie bramy
-- LLM konczylo sie naruszeniem FK (500). Dostosowanie do reszty tabel agentowych (0023): odwolanie do agents(id).
-- Istniejace wiersze nie pasujace do agents (id osoby z wczesnych testow) zerujemy, kolumna jest nullable.
ALTER TABLE llm_calls DROP CONSTRAINT IF EXISTS llm_calls_agent_id_fkey;
UPDATE llm_calls SET agent_id = NULL WHERE agent_id IS NOT NULL AND agent_id NOT IN (SELECT id FROM agents);
ALTER TABLE llm_calls ADD CONSTRAINT llm_calls_agent_id_fkey FOREIGN KEY (agent_id) REFERENCES agents (id);
