import { readFileSync } from 'node:fs';
import { createServer, type IncomingMessage, type Server as HttpServer, type ServerResponse } from 'node:http';
import { createServer as createHttpsServer } from 'node:https';
import type { AddressInfo } from 'node:net';
import { createError, toHttp, type ActionableError } from '@acos/contracts';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import type { ServiceTokenRegistry } from './auth.js';
import { createMcpServer } from './server.js';
import type { TaskStepReporter } from './steps.js';
import type { McpCatalog, ToolAccessSource } from './pruning.js';
import type { McpToolDeps } from './tools.js';

export interface McpTlsFiles {
  cert: string;
  key: string;
  ca: string;
}
export interface McpHttpOptions {
  host: string;
  port: number;
  /** mTLS (M1-T04): bez tej opcji serwer dziala jak w M0 (HTTP, tylko token); z nia wymaga certyfikatu klienta z CA. */
  tls?: McpTlsFiles;
  tokens: ServiceTokenRegistry;
  tools: McpToolDeps;
  steps: TaskStepReporter;
  /**
   * Karta stanowiskowa agenta (M2-T10): tools/resources/prompts spoza karty są ukryte, a tools/call zwraca FORBIDDEN.
   * Wymagane (fail closed, M2-H1): transport HTTP nigdy nie wystawia pełnej listy narzędzi bez źródła dostępu.
   */
  access: ToolAccessSource;
  catalog?: McpCatalog;
}
export interface McpHttpServer {
  port: number;
  close(): Promise<void>;
  /** Ponownie wczytuje cert/klucz/CA z dysku (rotacja bez przestoju; trwajace polaczenia nie sa zrywane). */
  reloadTls(): Promise<void>;
}

/** Loopback: 127.0.0.0/8, ::1, localhost. */
export function isLoopbackHost(host: string): boolean {
  const h = host.replace(/^\[|\]$/g, '').toLowerCase();
  return h === 'localhost' || h === '::1' || /^127\.\d+\.\d+\.\d+$/.test(h);
}

const MAX_BODY = 1_048_576;

function readJson(req: IncomingMessage): Promise<unknown> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let size = 0;
    req.on('data', (c: Buffer) => {
      size += c.length;
      if (size > MAX_BODY) {
        reject(new Error('Ciało żądania przekracza limit'));
        req.destroy();
        return;
      }
      chunks.push(c);
    });
    req.on('end', () => {
      try {
        resolve(chunks.length ? JSON.parse(Buffer.concat(chunks).toString('utf8')) : undefined);
      } catch (e) {
        reject(e);
      }
    });
    req.on('error', reject);
  });
}

export function sendError(res: ServerResponse, e: ActionableError): void {
  const h = toHttp(e);
  res.writeHead(h.status, { 'content-type': 'application/json', ...h.headers });
  res.end(JSON.stringify(h.body));
}

export interface WorkerDispatchDeps {
  tools: McpToolDeps;
  steps: TaskStepReporter;
  access: ToolAccessSource;
  catalog?: McpCatalog | undefined;
}

/**
 * Wspolna logika tras workera (/mcp i /internal/task-step) dla serwera node:http i dla Fastify (rdzen).
 * Zwraca false, gdy sciezka nie nalezy do workera (wywolujacy odpowiada 404). Uwierzytelnienie robi wywolujacy.
 */
export async function dispatchWorkerRequest(
  o: WorkerDispatchDeps,
  agentId: string,
  path: string,
  req: IncomingMessage,
  res: ServerResponse,
  body: unknown,
): Promise<boolean> {
  if (path === '/mcp') {
    const server = createMcpServer(o.tools, { agentId }, { access: o.access, catalog: o.catalog });
    const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
    res.on('close', () => {
      void transport.close();
      void server.close();
    });
    await server.connect(transport);
    await transport.handleRequest(req, res, body);
    return true;
  }
  if (path === '/internal/task-step') {
    const r = await o.steps.report(agentId, body);
    if (!r.ok) {
      sendError(res, r.error);
      return true;
    }
    res.writeHead(202, { 'content-type': 'application/json' }).end('{"accepted":true}');
    return true;
  }
  return false;
}

/** Serwer HTTP wewnętrznego MCP (Streamable HTTP, bezstanowy) + /internal/task-step; token serwisowy w Bearer. */
export async function startMcpHttpServer(o: McpHttpOptions): Promise<McpHttpServer> {
  // Obrona w głąb na wypadek wywołania z JS/rzutowania: brak access = odmowa startu, nie brak prunowania.
  if (!(o as { access?: ToolAccessSource }).access) {
    throw new Error('MCP HTTP wymaga źródła dostępu (access); bez niego agent widziałby wszystkie narzędzia.');
  }
  // F-13: bez TLS tylko loopback (statyczne tokeny w Bearer nie moga isc jawnym tekstem po sieci).
  if (!o.tls && !isLoopbackHost(o.host)) {
    throw new Error('MCP HTTP bez TLS dozwolony wylacznie na loopback; podaj tls lub host 127.0.0.1/::1.');
  }
  const err = (code: Parameters<typeof createError>[0]['code'], message: string) =>
    createError({ code, message, correlation_id: o.tools.newId() });

  const handler = (req: IncomingMessage, res: ServerResponse): void => {
    void (async () => {
      const path = (req.url ?? '').split('?')[0];
      const agentId = o.tokens.resolveAuthorization(req.headers.authorization);
      if (!agentId) return sendError(res, err('UNAUTHENTICATED', 'Brak lub niepoprawny token serwisowy.'));
      if (req.method !== 'POST') {
        res.writeHead(405, { allow: 'POST' }).end();
        return;
      }
      let body: unknown;
      try {
        body = await readJson(req);
      } catch {
        return sendError(res, err('VALIDATION_FAILED', 'Ciało żądania nie jest poprawnym JSON.'));
      }
      if (await dispatchWorkerRequest(o, agentId, path ?? '', req, res, body)) return;
      res.writeHead(404).end();
    })().catch(() => {
      if (!res.headersSent) sendError(res, err('INTERNAL', 'Błąd wewnętrzny serwera MCP.'));
      else res.end();
    });
  };
  const tlsOptions = (t: McpTlsFiles) => ({
    cert: readFileSync(t.cert),
    key: readFileSync(t.key),
    ca: readFileSync(t.ca),
  });
  const http: HttpServer = o.tls
    ? createHttpsServer({ ...tlsOptions(o.tls), requestCert: true, rejectUnauthorized: true, minVersion: 'TLSv1.3' }, handler)
    : createServer(handler);
  await new Promise<void>((resolve) => http.listen(o.port, o.host, resolve));
  return {
    port: (http.address() as AddressInfo).port,
    reloadTls: async () => {
      if (o.tls && 'setSecureContext' in http) {
        (http as unknown as { setSecureContext(o: object): void }).setSecureContext(tlsOptions(o.tls));
      }
    },
    close: () =>
      new Promise<void>((resolve, reject) => {
        http.close((e) => (e ? reject(e) : resolve()));
        http.closeAllConnections();
      }),
  };
}
