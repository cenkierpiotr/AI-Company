import { lookup as dnsLookup } from 'node:dns';
import { connect, isIP, type Socket } from 'node:net';
import { connect as tlsConnect } from 'node:tls';
import type { EslClient } from './freeswitch.js';

// Klient FreeSWITCH Event Socket (inbound ESL) wg dokumentacji protokolu (developer.signalwire.com/freeswitch, mod_event_socket).
// Przebieg: serwer wysyla 'Content-Type: auth/request'; klient 'auth <haslo>\n\n'; odpowiedz 'command/reply' z 'Reply-Text: +OK accepted'.
// 'api <cmd>\n\n' -> 'api/response' z Content-Length i cialem; 'bgapi <cmd>\n\n' -> 'command/reply' z 'Reply-Text: +OK Job-UUID: <uuid>' i 'Job-UUID'.
// Weryfikacja na zywym FreeSWITCH nadal wymagana (testy uzywaja atrapy serwera TCP).
// Polaczenie na wywolanie (connect, auth, komenda, close): brak stanu do utrzymania, prosty model bledow.
export interface EslConnectionOptions {
  host: string;
  port?: number;
  password: string;
  timeoutMs?: number;
  maxResponseBytes?: number;
  // T-02: walidacja adresu po rozwiazaniu DNS (rzuca przy niedozwolonym); wywolywana przy kazdym connect.
  assertAddress?: (address: string) => void;
  // Opcjonalny TLS (node:tls zamiast net). Weryfikacja certyfikatu zawsze wlaczona; servername = host (poza literalem IP).
  tls?: boolean;
  // Zaufane CA (zawartosc PEM) zamiast domyslnego magazynu; tylko gdy tls=true.
  tlsCa?: string | Buffer;
}
export interface EslClientWithBg extends EslClient {
  bgapi(command: string): Promise<string>;
}

const DEFAULT_PORT = 8021;
const DEFAULT_TIMEOUT_MS = 5000;
const DEFAULT_MAX_BYTES = 64 * 1024;
const MAX_HEADER_BYTES = 8 * 1024;
const JOB_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

interface Frame {
  headers: Map<string, string>;
  body: string;
}

// Ramki: naglowki 'Klucz: wartosc' konczone pusta linia, potem Content-Length bajtow ciala (jesli jest). Obsluga dzielenia na kawalki.
class FrameParser {
  private buf = Buffer.alloc(0);
  constructor(private readonly maxBody: number) {}

  push(chunk: Buffer): Frame[] {
    this.buf = Buffer.concat([this.buf, chunk]);
    const out: Frame[] = [];
    for (;;) {
      const end = this.buf.indexOf('\n\n');
      if (end < 0) {
        if (this.buf.length > MAX_HEADER_BYTES) throw new Error('esl_header_too_large');
        return out;
      }
      if (end > MAX_HEADER_BYTES) throw new Error('esl_header_too_large');
      const headers = new Map<string, string>();
      for (const line of this.buf.subarray(0, end).toString('utf8').split('\n')) {
        const i = line.indexOf(':');
        if (i > 0) headers.set(line.slice(0, i).trim().toLowerCase(), line.slice(i + 1).trim());
      }
      const rawLen = headers.get('content-length');
      let len = 0;
      if (rawLen !== undefined) {
        if (!/^\d{1,9}$/.test(rawLen)) throw new Error('esl_bad_content_length');
        len = Number(rawLen);
        if (len > this.maxBody) throw new Error('esl_response_too_large');
      }
      const start = end + 2;
      if (this.buf.length < start + len) return out;
      out.push({ headers, body: this.buf.subarray(start, start + len).toString('utf8') });
      this.buf = this.buf.subarray(start + len);
    }
  }
}

// Komenda trafia do jednej linii protokolu: CR/LF/NUL oznaczalyby wstrzykniecie dodatkowej komendy.
function assertSafeCommand(cmd: string): void {
  if (cmd.length === 0 || cmd.length > 4096 || /[\r\n\0]/.test(cmd)) throw new Error('esl_invalid_command');
}

export function createEslClient(o: EslConnectionOptions): EslClientWithBg {
  const port = o.port ?? DEFAULT_PORT;
  const timeoutMs = o.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const maxBytes = o.maxResponseBytes ?? DEFAULT_MAX_BYTES;
  if (!o.host || /[\s\0]/.test(o.host)) throw new Error('esl_invalid_host');
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('esl_invalid_port');
  if (o.password.length === 0 || /[\r\n\0]/.test(o.password)) throw new Error('esl_invalid_password');

  // Jedna sesja: czeka na ramki, kolejno obsluguje auth i komende. Bledy nigdy nie zawieraja hasla.
  const session = (line: string, expect: 'api/response' | 'command/reply'): Promise<Frame> =>
    new Promise<Frame>((resolve, reject) => {
      const parser = new FrameParser(maxBytes);
      let stage: 'greeting' | 'auth' | 'command' = 'greeting';
      let done = false;
      const guard = o.assertAddress;
      let blocked = false;
      const lookup = guard
        ? ((host: string, _opts: unknown, cb: (e: Error | null, addr?: string, fam?: number) => void) =>
            dnsLookup(host, { family: 0, verbatim: true }, (err, addr, fam) => {
              if (err) return cb(err);
              try {
                guard(addr);
              } catch {
                blocked = true;
                return cb(new Error('esl_address_blocked'));
              }
              cb(null, addr, fam);
            })) as never
        : undefined;
      const socket: Socket = o.tls
        ? tlsConnect({
            host: o.host,
            port,
            rejectUnauthorized: true,
            ...(isIP(o.host.replace(/^\[|\]$/g, '')) === 0 ? { servername: o.host } : {}),
            ...(o.tlsCa ? { ca: o.tlsCa } : {}),
            ...(lookup ? { lookup } : {}),
          })
        : connect({ host: o.host, port, ...(lookup ? { lookup } : {}) });
      const timer = setTimeout(() => finish(new Error('esl_timeout')), timeoutMs);
      const finish = (err: Error | null, frame?: Frame): void => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        socket.destroy();
        if (err) reject(err);
        else resolve(frame!);
      };
      socket.on('error', () => finish(new Error(blocked ? 'esl_address_blocked' : 'esl_connection_error')));
      socket.on('close', () => finish(new Error('esl_disconnected')));
      socket.on('data', (chunk: Buffer) => {
        let frames: Frame[];
        try {
          frames = parser.push(chunk);
        } catch (e) {
          finish(e as Error);
          return;
        }
        for (const f of frames) {
          const ct = f.headers.get('content-type');
          if (stage === 'greeting') {
            if (ct !== 'auth/request') return finish(new Error('esl_unexpected_greeting'));
            stage = 'auth';
            socket.write(`auth ${o.password}\n\n`);
          } else if (stage === 'auth') {
            if (ct !== 'command/reply' || !(f.headers.get('reply-text') ?? '').startsWith('+OK')) return finish(new Error('esl_auth_failed'));
            stage = 'command';
            socket.write(`${line}\n\n`);
          } else {
            if (ct === 'text/disconnect-notice') return finish(new Error('esl_disconnected'));
            if (ct !== expect) continue; // zdarzenia i inne ramki ignorujemy
            return finish(null, f);
          }
        }
      });
    });

  return {
    async api(command: string): Promise<string> {
      assertSafeCommand(command);
      const f = await session(`api ${command}`, 'api/response');
      return f.body;
    },
    async bgapi(command: string): Promise<string> {
      assertSafeCommand(command);
      const f = await session(`bgapi ${command}`, 'command/reply');
      const reply = f.headers.get('reply-text') ?? '';
      if (!reply.startsWith('+OK')) throw new Error('esl_bgapi_rejected');
      const job = f.headers.get('job-uuid') ?? '';
      if (!JOB_UUID.test(job)) throw new Error('esl_bgapi_no_job_uuid');
      return job;
    },
  };
}
