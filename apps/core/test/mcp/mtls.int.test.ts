// M1-T04: mTLS dla wewnetrznego MCP. Wymaga tylko openssl (certyfikaty generowane skryptem do katalogu tymczasowego).
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { request } from 'node:https';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { readFileSync } from 'node:fs';
import { FakeClock } from '@acos/testing';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import {
  EmptyVectorIndex,
  ServiceTokenRegistry,
  TaskStepReporter,
  startMcpHttpServer,
  type McpHttpServer,
  InMemoryTaskOwnership,
} from '../../src/mcp/index.js';
import { FULL_CARD, AGENT, RecordingPublisher, TASK } from './helpers.js';

const REPO = resolve(import.meta.dirname, '../../../..');
const TOKEN = 'k'.repeat(40);
let dir: string;
const sh = (script: string, ...args: string[]) =>
  execFileSync('bash', [join(REPO, script), ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
const paths = (name: string) => ({ cert: join(dir, `${name}.crt`), key: join(dir, `${name}.key`), ca: join(dir, 'ca.crt') });

beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), 'acos-pki-'));
  sh('infra/pki/make-ca.sh', dir);
  sh('infra/pki/issue-cert.sh', dir, 'core', 'server', '30', 'localhost', '127.0.0.1');
  sh('infra/pki/issue-cert.sh', dir, 'agent1', 'client', '30');
});
afterAll(() => rmSync(dir, { recursive: true, force: true }));

let srv: McpHttpServer | undefined;
afterEach(async () => {
  await srv?.close();
  srv = undefined;
});

async function start(): Promise<McpHttpServer> {
  const publisher = new RecordingPublisher();
  const clock = new FakeClock(new Date('2026-12-01T10:00:00Z'));
  let n = 0;
  const newId = () => `00000000-0000-4000-8000-${String(++n).padStart(12, '0')}`;
  srv = await startMcpHttpServer({
    host: '127.0.0.1',
    port: 0,
    tls: paths('core'),
    tokens: new ServiceTokenRegistry({ [AGENT]: TOKEN }),
    tools: {
      clock, newId, instance: 'acme', namedQueries: {}, vectorIndex: new EmptyVectorIndex(),
      intents: publisher,
      approvals: { request: async () => ({ approvalId: newId() }) },
      kpi: { record: async () => undefined },
    },
    steps: new TaskStepReporter({ publisher, clock, newId, instance: 'acme', tasks: new InMemoryTaskOwnership({ [TASK]: AGENT }) }),
    // Pelna karta (wszystkie 5 narzedzi): testy nie dotycza prunowania, ale access jest wymagane (fail closed).
    access: { access: async () => FULL_CARD },
  });
  return srv;
}

interface Reply { status: number; peerSerial: string }
function call(port: number, client: { cert: string; key: string; ca: string } | null, ca = paths('core').ca): Promise<Reply> {
  return new Promise((resolveP, reject) => {
    const req = request(
      {
        host: '127.0.0.1', port, path: '/mcp', method: 'POST', servername: 'localhost', agent: false,
        ca: readFileSync(ca),
        ...(client ? { cert: readFileSync(client.cert), key: readFileSync(client.key) } : {}),
        headers: { 'content-type': 'application/json', authorization: `Bearer ${TOKEN}`, accept: 'application/json, text/event-stream' },
      },
      (res) => {
        const serial = (res.socket as import('node:tls').TLSSocket).getPeerCertificate().serialNumber;
        res.resume();
        res.on('end', () => resolveP({ status: res.statusCode ?? 0, peerSerial: serial }));
      },
    );
    req.on('error', reject);
    req.end(JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }));
  });
}

describe('MCP mTLS', () => {
  it('agent bez certyfikatu klienta nie polaczy sie z MCP', async () => {
    const s = await start();
    await expect(call(s.port, null)).rejects.toThrow();
  });

  it('certyfikat klienta z obcego CA jest odrzucony', async () => {
    const s = await start();
    const other = mkdtempSync(join(tmpdir(), 'acos-pki-other-'));
    try {
      sh('infra/pki/make-ca.sh', other);
      sh('infra/pki/issue-cert.sh', other, 'intruz', 'client', '30');
      await expect(
        call(s.port, { cert: join(other, 'intruz.crt'), key: join(other, 'intruz.key'), ca: join(other, 'ca.crt') }),
      ).rejects.toThrow();
    } finally {
      rmSync(other, { recursive: true, force: true });
    }
  });

  it('agent z waznym certyfikatem laczy sie i przechodzi do warstwy tokenu', async () => {
    const s = await start();
    const r = await call(s.port, paths('agent1'));
    expect(r.status).toBe(200);
  });

  it('rotacja certyfikatu serwera bez przestoju: nowy numer seryjny, brak zerwanych zadan', async () => {
    const s = await start();
    const before = await call(s.port, paths('agent1'));
    sh('infra/pki/issue-cert.sh', dir, 'core', 'server', '30', 'localhost', '127.0.0.1');
    await s.reloadTls();
    const after = await call(s.port, paths('agent1'));
    expect(after.status).toBe(200);
    expect(after.peerSerial).not.toBe(before.peerSerial);
  });

  it('rotacja certyfikatu klienta: stary i nowy dzialaja rownolegle do wygasniecia', async () => {
    const s = await start();
    const oldCert = paths('agent1');
    const oldCopy = { ...oldCert, cert: join(dir, 'agent1-old.crt'), key: join(dir, 'agent1-old.key') };
    execFileSync('cp', [oldCert.cert, oldCopy.cert]);
    execFileSync('cp', [oldCert.key, oldCopy.key]);
    sh('infra/pki/issue-cert.sh', dir, 'agent1', 'client', '30');
    expect((await call(s.port, oldCopy)).status).toBe(200);
    expect((await call(s.port, paths('agent1'))).status).toBe(200);
  });
});
