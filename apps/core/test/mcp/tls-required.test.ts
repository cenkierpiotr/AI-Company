import { describe, expect, it } from 'vitest';
import { isLoopbackHost, startMcpHttpServer, type McpHttpOptions } from '../../src/mcp/http.js';

describe('F-13: MCP HTTP bez TLS tylko na loopback', () => {
  it('isLoopbackHost', () => {
    for (const h of ['127.0.0.1', '127.1.2.3', 'localhost', '::1', '[::1]']) expect(isLoopbackHost(h)).toBe(true);
    for (const h of ['0.0.0.0', '::', '10.0.0.5', 'example.com']) expect(isLoopbackHost(h)).toBe(false);
  });
  it('odmawia startu na 0.0.0.0 bez tls', async () => {
    const o = { host: '0.0.0.0', port: 0, access: { access: async () => [] } } as unknown as McpHttpOptions;
    await expect(startMcpHttpServer(o)).rejects.toThrow(/loopback/);
  });
});
