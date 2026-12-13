/** Normalizacja i walidacja IBAN (mod 97-10, ISO 13616). 26 cyfr bez prefiksu traktujemy jako polski NRB. */
export function normalizeIban(raw: string): string {
  const s = raw.replace(/\s+/g, '').toUpperCase();
  return /^\d{26}$/.test(s) ? `PL${s}` : s;
}

export function isValidIban(raw: string): boolean {
  const s = normalizeIban(raw);
  if (!/^[A-Z]{2}\d{2}[A-Z0-9]{11,30}$/.test(s)) return false;
  const rearranged = s.slice(4) + s.slice(0, 4);
  let rem = 0;
  for (const ch of rearranged) {
    const v = ch >= 'A' && ch <= 'Z' ? String(ch.charCodeAt(0) - 55) : ch;
    for (const d of v) rem = (rem * 10 + Number(d)) % 97;
  }
  return rem === 1;
}
