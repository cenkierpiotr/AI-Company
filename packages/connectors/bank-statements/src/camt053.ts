import { StatementParseError, type BankStatement, type StatementEntry } from './types.js';
import { all, parseXml, pick, txt, type XNode } from './xml.js';
import { disambiguate, makeDedupKey, normIban, parseAmountMinor } from './util.js';

function amt(n: XNode | undefined): { minor: bigint; ccy: string } {
  if (!n) throw new StatementParseError('brak elementu Amt');
  const ccy = n.attrs['Ccy'] ?? '';
  if (!/^[A-Z]{3}$/.test(ccy)) throw new StatementParseError('brak waluty (Ccy) w Amt');
  return { minor: parseAmountMinor(n.text, ccy), ccy };
}
const date = (n: XNode | undefined): string => (txt(n, 'Dt') || txt(n, 'DtTm')).slice(0, 10);

/** Parser CAMT.053 (ISO 20022 BankToCustomerStatement, wersje .001.02 do .001.08; elementy wspolne). Zwraca pierwszy Stmt. */
export function parseCamt053All(xml: string): BankStatement[] {
  const doc = parseXml(xml);
  if (doc.name !== 'Document') throw new StatementParseError('oczekiwano korzenia Document');
  const stmts = all(pick(doc, 'BkToCstmrStmt'), 'Stmt');
  if (stmts.length === 0) throw new StatementParseError('brak Stmt w CAMT.053');
  return stmts.map((st) => {
    const account = normIban(txt(st, 'Acct/Id/IBAN') || txt(st, 'Acct/Id/Othr/Id'));
    if (!account) throw new StatementParseError('brak numeru rachunku');
    let currency = txt(st, 'Acct/Ccy');
    let opening: BankStatement['opening'] = null;
    let closing: BankStatement['closing'] = null;
    for (const b of all(st, 'Bal')) {
      const code = txt(b, 'Tp/CdOrPrtry/Cd');
      const a = amt(pick(b, 'Amt'));
      const signed = txt(b, 'CdtDbtInd') === 'DBIT' ? -a.minor : a.minor;
      const val = { amountMinor: signed, date: date(pick(b, 'Dt')) };
      if (code === 'OPBD' || code === 'PRCD') opening = val;
      if (code === 'CLBD') closing = val;
      if (!currency) currency = a.ccy;
    }
    const entries: Omit<StatementEntry, 'dedupKey'>[] = [];
    for (const n of all(st, 'Ntry')) {
      if (txt(n, 'Sts/Cd') === 'PDNG' || txt(n, 'Sts') === 'PDNG') continue; // tylko zaksiegowane
      const a = amt(pick(n, 'Amt'));
      let credit = txt(n, 'CdtDbtInd') === 'CRDT';
      if (txt(n, 'RvslInd') === 'true') credit = !credit;
      const booking = date(pick(n, 'BookgDt'));
      const value = date(pick(n, 'ValDt')) || booking;
      const dtls = all(pick(n, 'NtryDtls'), 'TxDtls');
      const make = (minor: bigint, tx?: XNode): Omit<StatementEntry, 'dedupKey'> => {
        // kontrahent: przy wplywie (CRDT) jest nim Dbtr, przy wydatku Cdtr
        const side = credit ? 'Dbtr' : 'Cdtr';
        const acctSide = credit ? 'DbtrAcct' : 'CdtrAcct';
        const cp = txt(tx, `RltdPties/${side}/Nm`) || txt(tx, `RltdPties/${side}/Pty/Nm`) || txt(n, 'AddtlNtryInf');
        const iban = normIban(txt(tx, `RltdPties/${acctSide}/Id/IBAN`));
        const rem = all(pick(tx, 'RmtInf'), 'Ustrd').map((u) => u.text.trim()).join(' ') || txt(n, 'AddtlNtryInf');
        const e2e = txt(tx, 'Refs/EndToEndId');
        return {
          bookingDate: booking,
          valueDate: value,
          amountMinor: credit ? minor : -minor,
          currency: a.ccy,
          direction: credit ? 'credit' : 'debit',
          counterparty: cp,
          title: rem,
          ...(iban ? { counterpartyIban: iban } : {}),
          ...(e2e && e2e !== 'NOTPROVIDED' ? { endToEndId: e2e } : {}),
        };
      };
      if (dtls.length > 1) {
        for (const tx of dtls) {
          const ta = pick(tx, 'AmtDtls/TxAmt/Amt') ?? pick(tx, 'Amt');
          entries.push(make(ta ? amt(ta).minor : a.minor, tx));
        }
      } else entries.push(make(a.minor, dtls[0]));
    }
    return {
      format: 'camt053' as const,
      account,
      currency,
      opening,
      closing,
      entries: disambiguate(entries.map((e) => ({ ...e, dedupKey: makeDedupKey(account, e) }))),
      taint: 'untrusted' as const,
    };
  });
}

export function parseCamt053(xml: string): BankStatement {
  return parseCamt053All(xml)[0]!;
}
