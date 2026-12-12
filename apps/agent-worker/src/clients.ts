import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import type { StepReporter, TaskStep, ToolClient, ToolResult } from './types.js';

/** Klient narzędzi: wewnętrzny MCP core przez HTTP z tokenem serwisowym (bezstanowo, jedno połączenie na wywołanie). */
/** R-15 (F-25): token Bearer tylko po https (http dozwolone wylacznie dla loopback/localhost). */
export function assertSecureUrl(raw: string, label: string): void {
  const u = new URL(raw);
  const local = u.hostname === 'localhost' || u.hostname === '127.0.0.1' || u.hostname === '[::1]';
  const optIn = process.env['ACOS_ALLOW_HTTP_INTERNAL'] === '1'; // jawna zgoda dla sieci docker (mTLS w F-13)
  if (u.protocol !== 'https:' && !(u.protocol === 'http:' && (local || optIn))) throw new Error(`${label} musi uzywac https`);
}

export class McpToolClient implements ToolClient {
  constructor(
    private readonly baseUrl: string,
    private readonly token: string,
    private readonly timeoutMs = 30_000,
  ) {
    assertSecureUrl(baseUrl, 'URL MCP');
  }

  async callTool(name: string, args: Record<string, unknown>): Promise<ToolResult> {
    const timer = AbortSignal.timeout(this.timeoutMs);
    let onAbort: (() => void) | undefined;
    const timeout = new Promise<never>((_, rej) => {
      onAbort = () => rej(new Error(`Timeout wywolania MCP po ${this.timeoutMs} ms`));
      timer.addEventListener('abort', onAbort, { once: true });
    });
    try {
      return await Promise.race([this.callToolInner(name, args, timer), timeout]);
    } finally {
      if (onAbort) timer.removeEventListener('abort', onAbort);
    }
  }

  private async callToolInner(name: string, args: Record<string, unknown>, signal: AbortSignal): Promise<ToolResult> {
    const transport = new StreamableHTTPClientTransport(new URL('/mcp', this.baseUrl), {
      requestInit: { headers: { authorization: `Bearer ${this.token}` }, redirect: 'error', signal },
    });
    const client = new Client({ name: 'acos-agent-worker', version: '0.0.0' });
    await client.connect(transport);
    try {
      const res = await client.callTool({ name, arguments: args });
      const content = res.content as { type: string; text?: string }[] | undefined;
      const text = content?.find((c) => c.type === 'text')?.text ?? '{}';
      let body: Record<string, unknown>;
      try {
        body = JSON.parse(text) as Record<string, unknown>;
      } catch {
        body = { message: text };
      }
      return { isError: res.isError === true, body };
    } finally {
      await client.close();
    }
  }
}

/** Zgłasza kroki do core (/internal/task-step); core emituje evt.task.step. */
export class HttpStepReporter implements StepReporter {
  constructor(
    private readonly baseUrl: string,
    private readonly token: string,
  ) {
    assertSecureUrl(baseUrl, 'CORE_URL');
  }

  async report(step: TaskStep): Promise<void> {
    const res = await fetch(new URL('/internal/task-step', this.baseUrl), {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${this.token}` },
      body: JSON.stringify(step),
      // R-09: bez timeoutu zawieszony core blokuje worker w nieskonczonosc; redirect nie moze przenosic tokenu.
      redirect: 'error',
      signal: AbortSignal.timeout(10_000),
    });
    if (!res.ok) throw new Error(`Zgłoszenie kroku odrzucone: HTTP ${res.status}`);
  }
}
