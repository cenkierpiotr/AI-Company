import { createServer, type Server, type Socket } from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import { createEslClient } from '../../src/channels/telephony/adapters/freeswitch-esl.js';
import { registerTelephonyAdapters } from '../../src/channels/telephony/from-env.js';

const PASS = 'test-esl-pass';
const servers: Server[] = [];
afterEach(() => {
  for (const s of servers.splice(0)) s.close();
});

type Handler = (sock: Socket, line: string) => void;
async function fake(onCommand: Handler, opts: { acceptAuth?: boolean; greet?: boolean } = {}): Promise<{ port: number; lines: string[] }> {
  const lines: string[] = [];
  const srv = createServer((sock) => {
    sock.on('error', () => undefined);
    let buf = '';
    if (opts.greet !== false) sock.write('Content-Type: auth/request\n\n');
    sock.on('data', (d) => {
      buf += d.toString('utf8');
      let i: number;
      while ((i = buf.indexOf('\n\n')) >= 0) {
        const line = buf.slice(0, i);
        buf = buf.slice(i + 2);
        lines.push(line);
        if (line.startsWith('auth ')) {
          if (line === `auth ${PASS}` && opts.acceptAuth !== false) sock.write('Content-Type: command/reply\nReply-Text: +OK accepted\n\n');
          else sock.write('Content-Type: command/reply\nReply-Text: -ERR invalid\n\n');
        } else onCommand(sock, line);
      }
    });
  });
  servers.push(srv);
  await new Promise<void>((r) => srv.listen(0, '127.0.0.1', r));
  return { port: (srv.address() as { port: number }).port, lines };
}
const apiReply = (body: string): string => `Content-Type: api/response\nContent-Length: ${Buffer.byteLength(body)}\n\n${body}`;
const client = (port: number, extra: Record<string, unknown> = {}) => createEslClient({ host: '127.0.0.1', port, password: PASS, timeoutMs: 500, ...extra });

describe('ESL klient', () => {
  it('auth OK i api zwraca cialo', async () => {
    const s = await fake((sock, l) => sock.write(apiReply(l === 'api status' ? '+OK ready\n' : '-ERR no\n')));
    expect(await client(s.port).api('status')).toBe('+OK ready\n');
    expect(s.lines).toEqual([`auth ${PASS}`, 'api status']);
  });
  it('zwraca -ERR z serwera bez wyjatku', async () => {
    const s = await fake((sock) => sock.write(apiReply('-ERR NO_ANSWER\n')));
    expect(await client(s.port).api('originate x')).toBe('-ERR NO_ANSWER\n');
  });
  it('odrzucone haslo: blad bez hasla', async () => {
    const s = await fake(() => undefined, { acceptAuth: false });
    const e = await client(s.port).api('status').catch((x: Error) => x);
    expect((e as Error).message).toBe('esl_auth_failed');
    expect((e as Error).message).not.toContain(PASS);
  });
  it('ramka dzielona na kawalki', async () => {
    const s = await fake((sock) => {
      const f = apiReply('+OK 0123456789\n');
      let i = 0;
      const t = setInterval(() => {
        sock.write(f.slice(i, i + 3));
        i += 3;
        if (i >= f.length) clearInterval(t);
      }, 5);
    });
    expect(await client(s.port).api('status')).toBe('+OK 0123456789\n');
  });
  it('bgapi zwraca Job-UUID', async () => {
    const id = '11111111-2222-3333-4444-555555555555';
    const s = await fake((sock) => sock.write(`Content-Type: command/reply\nReply-Text: +OK Job-UUID: ${id}\nJob-UUID: ${id}\n\n`));
    expect(await client(s.port).bgapi('status')).toBe(id);
    expect(s.lines[1]).toBe('bgapi status');
  });
  it('bgapi -ERR', async () => {
    const s = await fake((sock) => sock.write('Content-Type: command/reply\nReply-Text: -ERR command not found\n\n'));
    await expect(client(s.port).bgapi('zzz')).rejects.toThrow('esl_bgapi_rejected');
  });
  it('timeout gdy serwer milczy', async () => {
    const s = await fake(() => undefined);
    await expect(client(s.port, { timeoutMs: 100 }).api('status')).rejects.toThrow('esl_timeout');
  });
  it('rozlaczenie w trakcie', async () => {
    const s = await fake((sock) => sock.destroy());
    await expect(client(s.port).api('status')).rejects.toThrow('esl_disconnected');
  });
  it('disconnect-notice', async () => {
    const s = await fake((sock) => sock.write('Content-Type: text/disconnect-notice\nContent-Length: 4\n\nbye\n'));
    await expect(client(s.port).api('status')).rejects.toThrow('esl_disconnected');
  });
  it('przekroczenie limitu odpowiedzi', async () => {
    const s = await fake((sock) => sock.write(apiReply('x'.repeat(2000))));
    await expect(client(s.port, { maxResponseBytes: 1000 }).api('status')).rejects.toThrow('esl_response_too_large');
  });
  it('niepoprawny Content-Length', async () => {
    const s = await fake((sock) => sock.write('Content-Type: api/response\nContent-Length: abc\n\n'));
    await expect(client(s.port).api('status')).rejects.toThrow('esl_bad_content_length');
  });
  it('brak powitania auth/request', async () => {
    const s = await fake(() => undefined, { greet: false });
    await expect(client(s.port, { timeoutMs: 100 }).api('status')).rejects.toThrow('esl_timeout');
  });
  it('blad polaczenia bez hasla w komunikacie', async () => {
    const e = await client(1).api('status').catch((x: Error) => x);
    expect((e as Error).message).toBe('esl_connection_error');
  });
  it('wstrzykniecie CRLF zablokowane', async () => {
    await expect(client(1).api('status\n\napi hupall')).rejects.toThrow('esl_invalid_command');
  });
  it('walidacja konfiguracji nie zdradza hasla', () => {
    expect(() => createEslClient({ host: '127.0.0.1', password: '' })).toThrow('esl_invalid_password');
    expect(() => createEslClient({ host: '127.0.0.1', port: 70000, password: PASS })).toThrow('esl_invalid_port');
  });
});

describe('ESL z env', () => {
  const resolver = { resolve: async () => null } as never;
  const run = async (env: Record<string, string>): Promise<boolean> => {
    let live = false;
    const registry = {
      register: (a: { code: string; send?: unknown }) => {
        if (a.code === 'sip-freeswitch') live = (a as unknown as { liveConfigured(): boolean }).liveConfigured();
      },
    } as never;
    registerTelephonyAdapters(registry, resolver, { ACOS_TELEPHONY_MODE: 'live', ACOS_TELEPHONY_ALLOWED_HOSTS: '127.0.0.1', ...env });
    return live;
  };
  it('domyslnie wylaczony', async () => {
    expect(await run({ ACOS_FS_ESL_HOST: '127.0.0.1', ACOS_FS_ESL_PASS: PASS })).toBe(false);
  });
  it('wlaczony flaga', async () => {
    expect(await run({ ACOS_FS_ESL_ENABLED: '1', ACOS_FS_ESL_HOST: '127.0.0.1', ACOS_FS_ESL_PASS: PASS })).toBe(true);
  });
  it('BLOCK_PRIVATE blokuje loopback', async () => {
    expect(await run({ ACOS_FS_ESL_ENABLED: '1', ACOS_FS_ESL_HOST: '127.0.0.1', ACOS_FS_ESL_PASS: PASS, ACOS_TELEPHONY_BLOCK_PRIVATE: '1' })).toBe(false);
  });
  it('host spoza allowlisty odrzucony', async () => {
    expect(await run({ ACOS_FS_ESL_ENABLED: '1', ACOS_FS_ESL_HOST: '10.1.2.3', ACOS_FS_ESL_PASS: PASS })).toBe(false);
  });
  it('brak hasla => wylaczony', async () => {
    expect(await run({ ACOS_FS_ESL_ENABLED: '1', ACOS_FS_ESL_HOST: '127.0.0.1' })).toBe(false);
  });
});
