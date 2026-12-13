import { StatementParseError, type BankStatement, type StatementEntry } from './types.js';
import { disambiguate, isoDate, makeDedupKey, normIban, parseAmountMinor } from './util.js';

interface Field {
  tag: string;
  value: string;
  line: number;
}

function splitFields(text: string): Field[] {
  const lines = text.replace(/\r\n?/g, '\n').split('\n');
  const out: Field[] = [];
  let cur: Field | null = null;
  lines.forEach((ln, i) => {
    const m = /^:(\d{2}[A-Z]?):(.*)$/.exec(ln);
    if (m) {
      cur = { tag: m[1]!, value: m[2]!, line: i + 1 };
      out.push(cur);
    } else if (ln.startsWith('-}') || ln.startsWith('{') || ln === '-') {
      cur = null;
    } else if (cur && ln.length > 0) {
      cur.value += '\n' + ln;
    }
  });
  return out;
}

function yymmdd(s: string, line: number): string {
  const m = /^(\d{2})(\d{2})(\d{2})$/.exec(s);
  if (!m) throw new StatementParseError(`niepoprawna data "${s}"`, line);
  const yy = Number(m[1]);
  return isoDate(String(yy >= 70 ? 1900 + yy : 2000 + yy), m[2]!, m[3]!);
}

function balance(f: Field): { amountMinor: bigint; date: string; ccy: string } {
  const m = /^([CD])(\d{6})([A-Z]{3})([\d,]+)$/.exec(f.value.trim());
  if (!m) throw new StatementParseError(`niepoprawne saldo :${f.tag}:`, f.line);
  const a = parseAmountMinor(m[4]!, m[3]!);
  return { amountMinor: m[1] === 'D' ? -a : a, date: yymmdd(m[2]!, f.line), ccy: m[3]! };
}

/** Rozbija :86: na tytul, kontrahenta, IBAN (polski format ?NN i SWIFT /KEY/). */
export function parse86(raw: string): { title: string; counterparty: string; iban?: string; endToEndId?: string } {
  const flat = raw.replace(/\n/g, '');
  if (/\?\d{2}/.test(flat)) {
    const sub = new Map<string, string>();
    const re = /\?(\d{2})([^?]*)/g;
    let m: RegExpExecArray | null;
    while ((m = re.exec(flat))) sub.set(m[1]!, (sub.get(m[1]!) ?? '') + m[2]!);
    const title = ['20', '21', '22', '23', '24', '25', '26', '27', '28', '29', '60', '61', '62', '63'].map((k) => sub.get(k) ?? '').join('').trim();
    // ?32 = nazwa kontrahenta, ?33 = adres: kontrahent to tylko nazwa (adres jest osobnym polem).
    const counterparty = (sub.get('32') ?? '').trim();
    const acct = sub.get('38')?.replace(/\s+/g, '');
    const out: ReturnType<typeof parse86> = { title, counterparty };
    if (acct) out.iban = normIban(acct);
    const e2e = /EREF\+([^\s?]+)/.exec(flat);
    if (e2e) out.endToEndId = e2e[1]!;
    return out;
  }
  // SWIFT: /EREF/.../NAME/.../IBAN/.../REMI/...
  if (/^\/[A-Z]{3,4}\//.test(flat)) {
    const kv = new Map<string, string>();
    const parts = flat.split(/\/([A-Z]{3,4})\//).slice(1);
    for (let i = 0; i < parts.length; i += 2) kv.set(parts[i]!, (kv.get(parts[i]!) ?? '') + (parts[i + 1] ?? ''));
    const out: ReturnType<typeof parse86> = { title: (kv.get('REMI') ?? kv.get('USTD') ?? '').trim(), counterparty: (kv.get('NAME') ?? kv.get('ORDP') ?? kv.get('BENM') ?? '').trim() };
    const iban = kv.get('IBAN') ?? kv.get('ACCW');
    if (iban) out.iban = normIban(iban);
    const e = kv.get('EREF');
    if (e && e !== 'NOTPROVIDED') out.endToEndId = e.trim();
    return out;
  }
  return { title: raw.replace(/\n/g, ' ').trim(), counterparty: '' };
}

/** Parser MT940 (SWIFT Customer Statement Message). Obsluguje wiele wyciagow w jednym pliku: zwraca pierwszy, reszte przez parseMt940All. */
export function parseMt940All(text: string): BankStatement[] {
  const fields = splitFields(text);
  if (fields.length === 0) throw new StatementParseError('brak pol MT940');
  const stmts: BankStatement[] = [];
  let cur: { account: string; ccy: string; opening: BankStatement['opening']; closing: BankStatement['closing']; entries: Omit<StatementEntry, 'dedupKey'>[]; open: boolean } | null = null;
  const finish = (): void => {
    if (!cur) return;
    if (!cur.closing) throw new StatementParseError('brak salda koncowego :62:');
    const acct = cur.account;
    stmts.push({
      format: 'mt940',
      account: acct,
      currency: cur.ccy,
      opening: cur.opening,
      closing: cur.closing,
      entries: disambiguate(cur.entries.map((e) => ({ ...e, dedupKey: makeDedupKey(acct, e) }))),
      taint: 'untrusted',
    });
    cur = null;
  };
  for (let i = 0; i < fields.length; i++) {
    const f = fields[i]!;
    switch (f.tag) {
      case '20':
        finish();
        cur = { account: '', ccy: '', opening: null, closing: null, entries: [], open: false };
        break;
      case '25':
        if (!cur) cur = { account: '', ccy: '', opening: null, closing: null, entries: [], open: false };
        cur.account = normIban(f.value.split('/')[0]!.split('\n')[0]!);
        break;
      case '60F':
      case '60M': {
        if (!cur) throw new StatementParseError('saldo przed :20:', f.line);
        const b = balance(f);
        cur.opening = { amountMinor: b.amountMinor, date: b.date };
        cur.ccy = b.ccy;
        break;
      }
      case '62F':
      case '62M': {
        if (!cur) throw new StatementParseError('saldo przed :20:', f.line);
        const b = balance(f);
        cur.closing = { amountMinor: b.amountMinor, date: b.date };
        if (!cur.ccy) cur.ccy = b.ccy;
        break;
      }
      case '61': {
        if (!cur) throw new StatementParseError(':61: przed :20:', f.line);
        const first = f.value.split('\n')[0]!;
        const m = /^(\d{6})(\d{4})?(RC|RD|C|D)([A-Z])?([\d,]+)N([A-Z0-9]{3})([^/\n]*)(?:\/\/(.*))?$/.exec(first);
        if (!m) throw new StatementParseError(`niepoprawne :61: "${first}"`, f.line);
        const val = yymmdd(m[1]!, f.line);
        const bookingDate = m[2] ? isoDate(val.slice(0, 4), m[2].slice(0, 2), m[2].slice(2)) : val;
        const abs = parseAmountMinor(m[5]!, cur.ccy || 'PLN');
        // RC (storno kredytu) zmniejsza saldo jak debet; RD (storno debetu) zwieksza.
        const credit = m[3] === 'C' || m[3] === 'RD';
        let title = '';
        let counterparty = '';
        let iban: string | undefined;
        let e2e: string | undefined;
        const nxt = fields[i + 1];
        if (nxt && nxt.tag === '86') {
          const p = parse86(nxt.value);
          title = p.title;
          counterparty = p.counterparty;
          iban = p.iban;
          e2e = p.endToEndId;
          i++;
        }
        const ref = m[7]!.trim();
        if (!e2e && ref && ref !== 'NONREF' && ref !== 'NOTPROVIDED') e2e = ref;
        const entry: Omit<StatementEntry, 'dedupKey'> = {
          bookingDate,
          valueDate: val,
          amountMinor: credit ? abs : -abs,
          currency: cur.ccy || 'PLN',
          direction: credit ? 'credit' : 'debit',
          counterparty,
          title,
          ...(iban ? { counterpartyIban: iban } : {}),
          ...(e2e ? { endToEndId: e2e } : {}),
        };
        cur.entries.push(entry);
        break;
      }
      default:
        break;
    }
  }
  finish();
  if (stmts.length === 0) throw new StatementParseError('brak wyciagu w pliku');
  return stmts;
}

export function parseMt940(text: string): BankStatement {
  return parseMt940All(text)[0]!;
}
