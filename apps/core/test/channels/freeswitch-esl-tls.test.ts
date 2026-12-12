import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createServer as createTlsServer, type Server } from 'node:tls';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createEslClient } from '../../src/channels/telephony/adapters/freeswitch-esl.js';

const PASS = 'tls-esl-pass';
let dir = '';
let cert: Buffer;
let key: Buffer;
const servers: Server[] = [];

function mkCert(name: string): { cert: Buffer; key: Buffer } {
  const k = join(dir, `${name}.key`);
  const c = join(dir, `${name}.crt`);
  execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', k, '-out', c, '-days', '1', '-subj', '/CN=localhost', '-addext', 'subjectAltName=DNS:localhost,IP:127.0.0.1'], { stdio: 'ignore' });
  return { cert: readFileSync(c), key: readFileSync(k) };
}

async function tlsFake(c: Buffer, k: Buffer): Promise<number> {
  const srv = createTlsServer({ cert: c, key: k }, (sock) => {
    sock.on('error', () => undefined);
    sock.write('Content-Type: auth/request\n\n');
    let buf = '';
    sock.on('data', (d) => {
      buf += d.toString('utf8');
      let i: number;
      while ((i = buf.indexOf('\n\n')) >= 0) {
        const line = buf.slice(0, i);
        buf = buf.slice(i + 2);
        if (line === `auth ${PASS}`) sock.write('Content-Type: command/reply\nReply-Text: +OK accepted\n\n');
        else if (line.startsWith('api ')) sock.write('Content-Type: api/response\nContent-Length: 3\n\nok\n');
      }
    });
  });
  servers.push(srv);
  await new Promise<void>((r) => srv.listen(0, '127.0.0.1', r));
  return (srv.address() as { port: number }).port;
}

beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), 'esl-tls-'));
  ({ cert, key } = mkCert('a'));
});
afterAll(() => {
  for (const s of servers) s.close();
  rmSync(dir, { recursive: true, force: true });
});

describe('ESL TLS', () => {
  it('udany handshake z zaufanym CA, servername z hosta', async () => {
    const port = await tlsFake(cert, key);
    const c = createEslClient({ host: 'localhost', port, password: PASS, timeoutMs: 2000, tls: true, tlsCa: cert });
    expect(await c.api('status')).toBe('ok\n');
  });

  it('assertAddress nadal dziala przy TLS', async () => {
    const port = await tlsFake(cert, key);
    const seen: string[] = [];
    const c = createEslClient({ host: 'localhost', port, password: PASS, timeoutMs: 2000, tls: true, tlsCa: cert, assertAddress: (a) => { seen.push(a); throw new Error('no'); } });
    await expect(c.api('status')).rejects.toThrow('esl_address_blocked');
    expect(seen.length).toBe(1);
  });

  it('odrzuca niezaufany certyfikat (brak CA)', async () => {
    const port = await tlsFake(cert, key);
    const c = createEslClient({ host: 'localhost', port, password: PASS, timeoutMs: 2000, tls: true });
    await expect(c.api('status')).rejects.toThrow('esl_connection_error');
  });

  it('odrzuca certyfikat podpisany przez inne CA', async () => {
    const other = mkCert('b');
    const port = await tlsFake(cert, key);
    const c = createEslClient({ host: 'localhost', port, password: PASS, timeoutMs: 2000, tls: true, tlsCa: other.cert });
    await expect(c.api('status')).rejects.toThrow('esl_connection_error');
  });
});
