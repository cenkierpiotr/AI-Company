import { describe, expect, it } from 'vitest';
import { McpToolClient, assertSecureUrl } from '../src/clients.js';
import { toolResultSources } from '../src/worker.js';

describe('R-15 (F-25): https i timeout', () => {
  it('odrzuca http poza loopback', () => {
    expect(() => assertSecureUrl('http://core.example.com', 'X')).toThrow(/https/);
    expect(() => new McpToolClient('http://core.example.com', 't')).toThrow(/https/);
    expect(() => assertSecureUrl('https://core.example.com', 'X')).not.toThrow();
    expect(() => assertSecureUrl('http://localhost:3000', 'X')).not.toThrow();
  });
  it('zawieszone wywolanie konczy sie timeoutem', async () => {
    const { createServer } = await import('node:http');
    const srv = createServer(() => { /* nigdy nie odpowiada */ });
    await new Promise<void>((r) => srv.listen(0, '127.0.0.1', r));
    const port = (srv.address() as { port: number }).port;
    const c = new McpToolClient(`http://127.0.0.1:${port}`, 't', 200);
    await expect(c.callTool('query_domain', {})).rejects.toThrow(/Timeout|abort/i);
    srv.closeAllConnections();
    srv.close();
  });
});

describe('R-13 (F-23): taint wyniku narzedzia', () => {
  it('domyslnie untrusted, tresc odpowiedzi nie podnosi zaufania', () => {
    expect(toolResultSources('vector_search', undefined)).toEqual(['external:tool:vector_search']);
    expect(toolResultSources('vector_search', 'human:u1')).toContain('external:tool:vector_search');
  });
  it('narzedzia rdzenia sa internal', () => {
    expect(toolResultSources('propose_intent', undefined)).toEqual(['system:core']);
  });
});
