type Env = Record<string, string | undefined>;

/**
 * P1-2: za reverse proxy bez ACOS_TRUST_PROXY wszyscy klienci maja jeden klucz limitu (adres proxy).
 * Zwraca ostrzezenia startowe; nie zmienia zachowania (zaufanie do proxy musi byc swiadoma decyzja operatora).
 */
export function trustProxyWarnings(env: Env): string[] {
  const out: string[] = [];
  const v = (env['ACOS_TRUST_PROXY'] ?? '').trim().toLowerCase();
  const unset = v === '' || v === '0' || v === 'false';
  if (unset && env['NODE_ENV'] === 'production' && env['ACOS_BEHIND_PROXY'] !== '0') {
    out.push('ACOS_TRUST_PROXY nie ustawiony: za reverse proxy limit zadan liczy jeden klucz (adres proxy). Ustaw liste CIDR proxy; wyciszenie: ACOS_BEHIND_PROXY=0.');
  }
  if (v === 'true' && env['NODE_ENV'] === 'production') {
    out.push('ACOS_TRUST_PROXY=true ufa kazdemu nadawcy X-Forwarded-For: uzywaj tylko gdy rdzen jest osiagalny wylacznie przez proxy; zalecana lista CIDR.');
  }
  return out;
}
