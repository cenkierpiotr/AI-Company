import { createHmac } from 'node:crypto';

const enc = (s: string): string => encodeURIComponent(s).replace(/[!'()*]/g, (c) => '%' + c.charCodeAt(0).toString(16).toUpperCase());

/**
 * OAuth 1.0a "one-legged" HMAC-SHA256 dla WooCommerce przez HTTP (zrodlo: dokumentacja REST WooCommerce,
 * sekcja Authentication over HTTP). Zwraca parametry oauth_* do dopisania do query. Ciala nie podpisuje.
 */
export function oauth1Params(opts: {
  method: string;
  url: string; // bez query
  query: Record<string, string>;
  consumerKey: string;
  consumerSecret: string;
  nonce: string;
  timestamp: number;
}): Record<string, string> {
  const oauth: Record<string, string> = {
    oauth_consumer_key: opts.consumerKey,
    oauth_nonce: opts.nonce,
    oauth_signature_method: 'HMAC-SHA256',
    oauth_timestamp: String(opts.timestamp),
  };
  const all = { ...opts.query, ...oauth };
  const norm = Object.keys(all)
    .sort()
    .map((k) => `${enc(k)}=${enc(all[k] as string)}`)
    .join('&');
  const base = `${opts.method.toUpperCase()}&${enc(opts.url)}&${enc(norm)}`;
  const sig = createHmac('sha256', `${enc(opts.consumerSecret)}&`).update(base).digest('base64');
  return { ...oauth, oauth_signature: sig };
}
