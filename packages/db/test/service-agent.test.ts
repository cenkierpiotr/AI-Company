import { describe, expect, it } from 'vitest';
import { registerServiceAgent, type SqlRunner, type TxRunner } from '../src/service-agent.js';

const ID = '11111111-1111-4111-8111-111111111111';

function fakeDb(existing: boolean) {
  const log: Array<{ text: string; params: unknown[] }> = [];
  const q: SqlRunner = async (text, params = []) => {
    log.push({ text, params });
    if (text.startsWith('SELECT 1 FROM agents')) return existing ? [{ '?column?': 1 }] : [];
    if (text.includes('INSERT INTO people')) return [{ id: 'person-1' }];
    if (text.includes('FROM agent_manifests')) return [];
    if (text.includes('INSERT INTO agent_manifests')) return [{ id: 'man-1' }];
    if (text.includes('INSERT INTO ai_systems')) return [{ id: 'sys-1' }];
    return [];
  };
  const db: TxRunner = { begin: (fn) => fn(q) };
  return { db, log };
}

describe('registerServiceAgent', () => {
  it('zaklada osobe, manifest, wpis rejestru AI i aktywnego agenta o zadanym id', async () => {
    const { db, log } = fakeDb(false);
    expect(await registerServiceAgent(db, ID)).toBe('created');
    const ins = log.find((l) => l.text.includes('INSERT INTO agents'));
    expect(ins?.params).toEqual([ID, 'person-1', 'man-1', 'sys-1']);
    expect(ins?.text).toContain("'active'");
  });

  it('jest idempotentne: istniejacy agent nie jest zmieniany', async () => {
    const { db, log } = fakeDb(true);
    expect(await registerServiceAgent(db, ID)).toBe('exists');
    expect(log.some((l) => l.text.includes('INSERT'))).toBe(false);
  });

  it('odrzuca AGENT_ID niebedacy UUID', async () => {
    await expect(registerServiceAgent(fakeDb(false).db, 'abc')).rejects.toThrow(/UUID/);
  });
});
