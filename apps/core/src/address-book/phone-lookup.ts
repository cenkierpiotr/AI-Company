import { createHmac } from 'node:crypto';

// K-01: klucz skrotu do wyszukiwania po numerze. Produkcyjnie ACOS_PHONE_LOOKUP_KEY; fallback tylko dla dev/testow.
const DEV_KEY = 'acos-phone-lookup-dev';

export function normalizePhone(n: string): string {
  const t = n.trim();
  return (t.startsWith('+') ? '+' : '') + t.replace(/\D/g, '');
}

export function phoneLookupHash(number: string, key: string = process.env['ACOS_PHONE_LOOKUP_KEY'] ?? DEV_KEY): Buffer {
  return createHmac('sha256', key).update(normalizePhone(number)).digest();
}
