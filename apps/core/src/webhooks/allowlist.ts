import { isIP } from 'node:net';

type Env = Record<string, string | undefined>;

/** ACOS_WEBHOOK_ALLOWED_HOSTS: lista po przecinku; wpis "host" (dokladny) lub "*.domena" (tylko subdomeny). Pusta = nic nie wychodzi. */
export function parseAllowedHosts(env: Env): string[] {
  return (env['ACOS_WEBHOOK_ALLOWED_HOSTS'] ?? '')
    .split(',')
    .map((h) => h.trim().toLowerCase())
    .filter((h) => h.length > 0);
}

function isPrivateOrLocal(host: string): boolean {
  const h = host.replace(/^\[|\]$/g, '');
  if (h === 'localhost' || h.endsWith('.localhost') || h.endsWith('.local') || h.endsWith('.internal')) return true;
  const v = isIP(h);
  if (v === 4) {
    const [a, b] = h.split('.').map(Number) as [number, number];
    return a === 10 || a === 127 || a === 0 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127);
  }
  return v === 6; // literaly IPv6 nigdy (ochrona SSRF); uzywaj nazw DNS
}

export type UrlCheck =
  | { ok: true; url: URL }
  | { ok: false; reason: 'INVALID_URL' | 'NOT_HTTPS' | 'CREDENTIALS_IN_URL' | 'PRIVATE_HOST' | 'HOST_NOT_ALLOWED' };

/** Tylko https na porcie domyslnym, bez danych logowania w URL, bez hostow prywatnych, host na allowliscie. */
export function checkWebhookUrl(raw: string, allowed: readonly string[]): UrlCheck {
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    return { ok: false, reason: 'INVALID_URL' };
  }
  if (u.protocol !== 'https:') return { ok: false, reason: 'NOT_HTTPS' };
  if (u.username || u.password) return { ok: false, reason: 'CREDENTIALS_IN_URL' };
  if (u.port !== '') return { ok: false, reason: 'INVALID_URL' };
  const host = u.hostname.toLowerCase();
  if (isPrivateOrLocal(host)) return { ok: false, reason: 'PRIVATE_HOST' };
  const hit = allowed.some((a) => (a.startsWith('*.') ? host.endsWith(a.slice(1)) && host.length > a.length - 1 : host === a));
  return hit ? { ok: true, url: u } : { ok: false, reason: 'HOST_NOT_ALLOWED' };
}
