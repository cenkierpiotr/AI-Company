import { readFileSync } from 'node:fs';
import type { Clock } from '@acos/contracts';
import type { ChannelRegistry } from '../registry.js';
import { instrumentAdapter, type TelephonyMetrics } from '../../metrics/telephony-metrics.js';
import { AsteriskAriAdapter } from './adapters/asterisk-ari.js';
import { FreeSwitchAdapter, type EslClient } from './adapters/freeswitch.js';
import { createEslClient } from './adapters/freeswitch-esl.js';
import { GenericHttpAdapter } from './adapters/generic-http.js';
import { JasminSmsAdapter } from './adapters/jasmin.js';
import { assertAllowedUrl, assertResolvedAddress, createSafeHttpClient, parseHostAllowlist, ssrfPolicyFromEnv } from './security.js';
import type { CallEventParser, RecipientResolver, SmsCallbackParser } from './types.js';

// Fabryka adapterow z env. Domyslnie wszystko w trybie fake (zero sieci). Tryb live wymaga ACOS_TELEPHONY_MODE=live
// ORAZ ACOS_TELEPHONY_ALLOWED_HOSTS (allowlista SSRF); sekrety tylko z env, nigdy z kodu.
export interface TelephonyWiring {
  callParsers: Map<string, CallEventParser>;
  smsParsers: Map<string, SmsCallbackParser>;
}

export function registerTelephonyAdapters(registry: ChannelRegistry, resolver: RecipientResolver, env: Record<string, string | undefined>, clock?: Clock, metrics?: TelephonyMetrics): TelephonyWiring {
  const live = env['ACOS_TELEPHONY_MODE'] === 'live';
  const allow = parseHostAllowlist(env['ACOS_TELEPHONY_ALLOWED_HOSTS']);
  const mode = live && allow.size > 0 ? ('live' as const) : ('fake' as const);
  const http = mode === 'live' ? createSafeHttpClient(allow, fetch, ssrfPolicyFromEnv(env)) : undefined;
  const base = { mode, resolver, ...(http ? { http } : {}) };
  const opt = (k: string): string | undefined => (env[k] && env[k] !== '' ? env[k] : undefined);
  const w: TelephonyWiring = { callParsers: new Map(), smsParsers: new Map() };

  const ari = new AsteriskAriAdapter({
    ...base,
    code: 'sip-asterisk',
    app: opt('ACOS_ARI_APP') ?? 'acos',
    ...(opt('ACOS_ARI_URL') ? { baseUrl: opt('ACOS_ARI_URL') } : {}),
    ...(opt('ACOS_ARI_USER') && opt('ACOS_ARI_PASS') ? { secrets: { user: opt('ACOS_ARI_USER')!, pass: opt('ACOS_ARI_PASS')! } } : {}),
  } as ConstructorParameters<typeof AsteriskAriAdapter>[0]);
  const esl = mode === 'live' ? eslFromEnv(env, allow) : undefined;
  const fs = new FreeSwitchAdapter({
    ...base,
    ...(esl ? { esl } : {}),
    code: 'sip-freeswitch',
    ...(opt('ACOS_FS_URL') ? { baseUrl: opt('ACOS_FS_URL') } : {}),
    ...(opt('ACOS_FS_USER') && opt('ACOS_FS_PASS') ? { secrets: { user: opt('ACOS_FS_USER')!, pass: opt('ACOS_FS_PASS')! } } : {}),
  } as ConstructorParameters<typeof FreeSwitchAdapter>[0]);
  const jasmin = new JasminSmsAdapter({
    ...base,
    code: 'sms-jasmin',
    ...(opt('ACOS_JASMIN_URL') ? { baseUrl: opt('ACOS_JASMIN_URL') } : {}),
    ...(opt('ACOS_JASMIN_DLR_URL') ? { dlrUrl: opt('ACOS_JASMIN_DLR_URL') } : {}),
    ...(opt('ACOS_TELEPHONY_WEBHOOK_SECRET_SMS_JASMIN') ? { dlrTokenSecret: opt('ACOS_TELEPHONY_WEBHOOK_SECRET_SMS_JASMIN') } : {}),
    ...(opt('ACOS_JASMIN_USER') && opt('ACOS_JASMIN_PASS') ? { secrets: { username: opt('ACOS_JASMIN_USER')!, password: opt('ACOS_JASMIN_PASS')! } } : {}),
  } as ConstructorParameters<typeof JasminSmsAdapter>[0]);
  const sms = new GenericHttpAdapter({
    ...base,
    code: 'sms-http',
    kind: 'sms',
    ...(clock ? { clock } : {}),
    path: opt('ACOS_SMS_HTTP_PATH') ?? '/send',
    ...(opt('ACOS_SMS_HTTP_URL') ? { baseUrl: opt('ACOS_SMS_HTTP_URL') } : {}),
    secrets: { ...(opt('ACOS_SMS_HTTP_BEARER') ? { bearer: opt('ACOS_SMS_HTTP_BEARER') } : {}), ...(opt('ACOS_SMS_HTTP_HMAC') ? { hmacSecret: opt('ACOS_SMS_HTTP_HMAC') } : {}) },
  } as ConstructorParameters<typeof GenericHttpAdapter>[0]);

  for (const a of [ari, fs, jasmin, sms]) registry.register(metrics ? instrumentAdapter(a, metrics) : a);
  w.callParsers.set(ari.code, ari).set(fs.code, fs);
  w.smsParsers.set(jasmin.code, jasmin).set(sms.code, sms);
  return w;
}

// ESL domyslnie wylaczony: ACOS_FS_ESL_ENABLED=1 + ACOS_FS_ESL_HOST (+ ACOS_FS_ESL_PORT, domyslnie 8021) + haslo z ACOS_FS_ESL_PASS_FILE
// (plik, preferowane) albo ACOS_FS_ESL_PASS. Host musi byc na allowliscie i przejsc polityke SSRF (ACOS_TELEPHONY_BLOCK_PRIVATE). Opcjonalnie ACOS_FS_ESL_TLS=1 (+ ACOS_FS_ESL_TLS_CA). Bledna konfiguracja => ESL wylaczony.
function eslFromEnv(env: Record<string, string | undefined>, allow: ReadonlySet<string>): EslClient | undefined {
  if (env['ACOS_FS_ESL_ENABLED'] !== '1') return undefined;
  const host = env['ACOS_FS_ESL_HOST']?.trim();
  if (!host) return undefined;
  const port = env['ACOS_FS_ESL_PORT'] ? Number(env['ACOS_FS_ESL_PORT']) : 8021;
  const passFile = env['ACOS_FS_ESL_PASS_FILE'];
  let password: string | undefined;
  try {
    password = passFile ? readFileSync(passFile, 'utf8').replace(/[\r\n]+$/, '') : env['ACOS_FS_ESL_PASS'];
  } catch {
    return undefined;
  }
  if (!password) return undefined;
  try {
    const tls = env['ACOS_FS_ESL_TLS'] === '1';
    const caFile = env['ACOS_FS_ESL_TLS_CA']?.trim();
    const tlsCa = tls && caFile ? readFileSync(caFile) : undefined;
    // Przy TLS schemat https: host zewnetrzny nie wymaga ACOS_TELEPHONY_PLAINTEXT_HOSTS ani nie jest odrzucany przez requireHttpsExternal.
    assertAllowedUrl(`${tls ? 'https' : 'http'}://${host.includes(':') && !host.startsWith('[') ? `[${host}]` : host}:${port}`, allow, { allowLoopback: true, policy: ssrfPolicyFromEnv(env) });
    const policy = ssrfPolicyFromEnv(env);
    return createEslClient({
      host,
      port,
      password,
      ...(tls ? { tls: true } : {}),
      ...(tlsCa ? { tlsCa } : {}),
      // Adres po DNS: loopback dozwolony (jak w allowLoopback powyzej), reszta wg polityki SSRF (metadane, CGNAT, prywatne).
      assertAddress: (addr) => {
        if (addr === '::1' || addr.startsWith('127.')) return;
        assertResolvedAddress(addr, policy);
      },
    });
  } catch {
    return undefined;
  }
}
