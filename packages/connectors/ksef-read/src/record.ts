/**
 * Nagrywanie wymian z API KSeF (srodowisko testowe MF, tylko okno dzienne, tylko po G4).
 * Uruchomienie: KSEF_BASE_URL, KSEF_CONTEXT_NIP, KSEF_TOKEN, KSEF_PUBLIC_KEY_PEM (sciezka), KSEF_OUT.
 * Sekrety wylacznie z env (SecretStore wstrzykuje je do procesu), nigdy z repo.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { RecordingTransport, isWithinPollingWindow, type HttpRequest, type HttpResponse, type RecordedExchange } from '@acos/connector-sdk';
import { assertKsefTestEnv } from './env-guard.js';
import { KsefApiSource, rsaOaepEncryptor } from './ksef-client.js';

function env(name: string): string {
  const v = process.env[name];
  if (!v) throw new Error(`brak zmiennej ${name} (dostep G4 niezalatwiony?)`);
  return v;
}

async function main(): Promise<void> {
  // eslint-disable-next-line no-restricted-syntax -- CLI nagrywania, brak Clock w tym kontekscie
  if (!isWithinPollingWindow(new Date())) throw new Error('nagrywanie tylko w oknie dziennym 07:00-18:30 Europe/Warsaw');
  const base = env('KSEF_BASE_URL');
  assertKsefTestEnv(process.env);
  const real = {
    async request(r: HttpRequest): Promise<HttpResponse> {
      const res = await fetch(base + r.path, { method: r.method, headers: r.headers ?? {}, body: r.body ?? null });
      const headers: Record<string, string> = {};
      res.headers.forEach((v, k) => (headers[k] = v));
      return { status: res.status, headers, body: await res.text() };
    },
  };
  const log: RecordedExchange[] = [];
  // Tokeny w cialach odpowiedzi i zaszyfrowany token w zadaniu to sekrety: nie trafiaja do nagran.
  const scrub = (b: string | undefined): string | undefined =>
    b?.replace(/("(?:token|encryptedToken)"\s*:\s*")[^"]*(")/g, '$1redacted$2');
  const sink = (e: RecordedExchange): void => {
    const request = { ...e.request };
    const rb = scrub(request.body);
    if (rb !== undefined) request.body = rb;
    log.push({ request, response: { ...e.response, body: scrub(e.response.body) ?? '' } });
  };
  const src = new KsefApiSource({
    transport: new RecordingTransport(real, sink),
    contextNip: env('KSEF_CONTEXT_NIP'),
    ksefToken: env('KSEF_TOKEN'),
    encrypt: rsaOaepEncryptor(readFileSync(env('KSEF_PUBLIC_KEY_PEM'), 'utf8')),
    // eslint-disable-next-line no-restricted-syntax -- CLI nagrywania, brak Clock w tym kontekscie
    now: () => new Date(),
  });
  const from = process.env['KSEF_FROM'] ?? '2026-01-01';
  const to = process.env['KSEF_TO'] ?? '2026-12-31';
  const list = await src.list({ from, to, subject: 'buyer' });
  for (const m of list.slice(0, 20)) await src.fetchXml(m.ksefNumber);
  writeFileSync(env('KSEF_OUT'), JSON.stringify(log, null, 2));
}

main().catch((e: unknown) => {
  console.error(e instanceof Error ? e.message : String(e));
  process.exit(1);
});
