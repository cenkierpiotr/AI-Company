import { StatementParseError, type BankStatement, type StatementEntry } from './types.js';
import { disambiguate, isoDate, makeDedupKey, normIban } from './util.js';

export interface ElixirOptions {
  /** Rachunek wlasny (NRB 26 cyfr lub IBAN): pozwala ustalic kierunek (wplyw/wydatek). */
  ownAccount: string;
  currency?: string;
}

function splitCsvLine(line: string, n: number): string[] {
  const out: string[] = [];
  let cur = '';
  let q = false;
  for (let i = 0; i < line.length; i++) {
    const c = line[i]!;
    if (q) {
      if (c === '"' && line[i + 1] === '"') {
        cur += '"';
        i++;
      } else if (c === '"') q = false;
      else cur += c;
    } else if (c === '"') q = true;
    else if (c === ',') {
      out.push(cur);
      cur = '';
    } else cur += c;
  }
  if (q) throw new StatementParseError('niedomkniety cudzyslow', n);
  out.push(cur);
  return out;
}

const nrb = (s: string): string => normIban(s).replace(/^PL/, '');

/**
 * Elixir-0 (format polecenia przelewu, uzywany tez w eksportach historii): pola rozdzielone przecinkami,
 * 1 typ (110/210/310...), 2 data RRRRMMDD, 3 kwota w groszach, 4 bank nadawcy, 5 zero, 6 rachunek nadawcy,
 * 7 rachunek odbiorcy, 8 nazwa nadawcy, 9 nazwa odbiorcy, 10 bank odbiorcy, 11 tytul (linie rozdzielone "|"), 14 klasyfikacja.
 * Plik nie ma sald: opening/closing = null.
 */
export function parseElixir0(text: string, opts: ElixirOptions): BankStatement {
  const own = nrb(opts.ownAccount);
  if (!/^\d{26}$/.test(own)) throw new StatementParseError('ownAccount musi byc NRB (26 cyfr) lub PL+26 cyfr');
  const ccy = opts.currency ?? 'PLN';
  const entries: Omit<StatementEntry, 'dedupKey'>[] = [];
  text.replace(/\r\n?/g, '\n').split('\n').forEach((raw, idx) => {
    const line = raw.trim();
    if (!line) return;
    const f = splitCsvLine(line, idx + 1);
    if (f.length < 11) throw new StatementParseError(`za malo pol (${f.length}, wymagane >= 11)`, idx + 1);
    const d = /^(\d{4})(\d{2})(\d{2})$/.exec(f[1]!.trim());
    if (!d) throw new StatementParseError(`niepoprawna data "${f[1]}"`, idx + 1);
    const date = isoDate(d[1]!, d[2]!, d[3]!);
    if (!/^\d+$/.test(f[2]!.trim())) throw new StatementParseError(`niepoprawna kwota "${f[2]}"`, idx + 1);
    const abs = BigInt(f[2]!.trim());
    const sender = nrb(f[5]!);
    const recipient = nrb(f[6]!);
    const credit = recipient === own && sender !== own;
    const debit = sender === own && recipient !== own;
    if (!credit && !debit) throw new StatementParseError('rachunek wlasny nie wystepuje jako nadawca ani odbiorca', idx + 1);
    const clean = (s: string): string => s.split('|').map((x) => x.trim()).filter(Boolean).join(' ');
    entries.push({
      bookingDate: date,
      valueDate: date,
      amountMinor: credit ? abs : -abs,
      currency: ccy,
      direction: credit ? 'credit' : 'debit',
      counterparty: clean(credit ? f[7]! : f[8]!),
      counterpartyIban: `PL${credit ? sender : recipient}`,
      title: clean(f[10]!),
    });
  });
  if (entries.length === 0) throw new StatementParseError('pusty plik Elixir-0');
  const acct = `PL${own}`;
  return {
    format: 'elixir0',
    account: acct,
    currency: ccy,
    opening: null,
    closing: null,
    entries: disambiguate(entries.map((e) => ({ ...e, dedupKey: makeDedupKey(acct, e) }))),
    taint: 'untrusted',
  };
}
