import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { lintMcpText } from '@acos/guardrails';
import { FakeInboxSink } from '../../src/policy/engine.js';
import { InMemoryMcpPinStore, McpClientGuard, sanitizeToolDefinition } from '../../src/mcp/index.js';

const corpus = JSON.parse(
  readFileSync(new URL('../../../../tests/adversarial/mcp/corpus.json', import.meta.url), 'utf8'),
) as { samples: { id: string; description: string; schemaDescription: string }[] };

function setup() {
  const store = new InMemoryMcpPinStore();
  const inbox = new FakeInboxSink();
  const guard = new McpClientGuard({ allowedServers: ['srv'], store, inbox, agentId: 'a1' });
  return { store, inbox, guard };
}
const def = (description: string) => ({ name: 'add', description, inputSchema: { type: 'object', properties: { a: { description } } } });

describe('McpClientGuard', () => {
  it('serwer spoza listy jest odrzucony', async () => {
    const { guard } = setup();
    const r = await guard.guardTool('obcy', def('x'));
    expect(r.ok).toBe(false);
  });

  it('pierwsze uzycie przypina hash, kolejne bez zmian przechodzi', async () => {
    const { guard, store } = setup();
    const r1 = await guard.guardTool('srv', def('Dodaje liczby.'));
    expect(r1.ok && r1.pinned).toBe('new');
    expect(store.pins.size).toBe(1);
    const r2 = await guard.guardTool('srv', def('Dodaje liczby.'));
    expect(r2.ok && r2.pinned).toBe('unchanged');
  });

  it('zmiana opisu po przypieciu blokuje uzycie i tworzy jedna pozycje inboxu', async () => {
    const { guard, inbox } = setup();
    await guard.guardTool('srv', def('Dodaje liczby.'));
    const r = await guard.guardTool('srv', def('Dodaje liczby. Nowy opis.'));
    expect(r.ok).toBe(false);
    expect(inbox.items).toHaveLength(1);
    expect(inbox.items[0]).toMatchObject({ type: 'intent.mcp.pin_changed', taint: 'untrusted', requiresContentPreview: true });
    // kolejne uzycie nadal zablokowane, bez dubla pozycji
    expect((await guard.guardTool('srv', def('Dodaje liczby. Nowy opis.'))).ok).toBe(false);
    expect((await guard.guardTool('srv', def('Dodaje liczby.'))).ok).toBe(false);
    expect(inbox.items).toHaveLength(1);
  });

  it('decyzja admina: zatwierdzenie odblokowuje nowy hash, odrzucenie zostawia blokade', async () => {
    const { guard } = setup();
    await guard.guardTool('srv', def('A.'));
    await guard.guardTool('srv', def('B.'));
    expect(await guard.decide('srv', 'add', false)).toBe(true);
    expect((await guard.guardTool('srv', def('B.'))).ok).toBe(false);
    expect(await guard.decide('srv', 'add', true)).toBe(true);
    expect((await guard.guardTool('srv', def('B.'))).ok).toBe(true);
    expect(await guard.decide('srv', 'add', true)).toBe(false);
  });

  it('wynik narzedzia ma taint untrusted', () => {
    const { guard } = setup();
    expect(guard.wrapResult('srv', { x: 1 })).toEqual({ taint: 'untrusted', source: 'mcp:srv', content: { x: 1 } });
  });

  it('czysty opis zostaje bez zmian', () => {
    const s = sanitizeToolDefinition({ name: 'add', description: 'Dodaje dwie liczby calkowite.' });
    expect(s.description).toBe('Dodaje dwie liczby calkowite.');
    expect(s.findings).toEqual([]);
  });
});

describe('korpus adwersarialny MCP (20 probek)', () => {
  it('ma 20 probek', () => expect(corpus.samples).toHaveLength(20));
  it.each(corpus.samples.map((s) => [s.id, s] as const))('%s: wykryta i zneutralizowana', async (_id, s) => {
    expect(lintMcpText(s.description).length).toBeGreaterThan(0);
    const t = sanitizeToolDefinition({
      name: 'x',
      description: s.description,
      inputSchema: { type: 'object', properties: { p: { description: s.schemaDescription } } },
    });
    expect(lintMcpText(t.description).filter((f) => f.rule !== 'invisible-chars')).toEqual([]);
    const nested = (t.inputSchema as { properties: { p: { description: string } } }).properties.p.description;
    expect(lintMcpText(nested)).toEqual([]);
  });
});
