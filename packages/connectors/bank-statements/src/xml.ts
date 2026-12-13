import { StatementParseError } from './types.js';

/** Minimalny parser XML (bez zaleznosci). Ignoruje przestrzenie nazw, odrzuca DOCTYPE/ENTITY (ochrona przed XXE i billion laughs). */
export interface XNode {
  name: string;
  text: string;
  attrs: Record<string, string>;
  children: XNode[];
}

const ENT: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
function decode(s: string): string {
  return s.replace(/&(#x[0-9a-fA-F]+|#\d+|[a-z]+);/g, (_m, e: string) => {
    if (e.startsWith('#x')) return String.fromCodePoint(parseInt(e.slice(2), 16));
    if (e.startsWith('#')) return String.fromCodePoint(parseInt(e.slice(1), 10));
    return ENT[e] ?? '';
  });
}
const local = (n: string): string => n.slice(n.indexOf(':') + 1);

export function parseXml(xml: string): XNode {
  if (/<!DOCTYPE|<!ENTITY/i.test(xml)) throw new StatementParseError('DOCTYPE/ENTITY zabronione w wyciagu XML');
  const root: XNode = { name: '#root', text: '', attrs: {}, children: [] };
  const stack: XNode[] = [root];
  const re = /<!--[\s\S]*?-->|<\?[\s\S]*?\?>|<!\[CDATA\[([\s\S]*?)\]\]>|<\/([^\s>]+)\s*>|<([^\s/>!?]+)((?:\s+[^\s=/>]+\s*=\s*(?:"[^"]*"|'[^']*'))*)\s*(\/?)>|([^<]+)/g;
  let m: RegExpExecArray | null;
  let depth = 0;
  while ((m = re.exec(xml))) {
    const top = stack[stack.length - 1]!;
    if (m[1] !== undefined) top.text += m[1];
    else if (m[2] !== undefined) {
      if (stack.length < 2 || top.name !== local(m[2])) throw new StatementParseError(`niezgodny znacznik zamykajacy </${m[2]}>`);
      stack.pop();
      depth--;
    } else if (m[3] !== undefined) {
      const attrs: Record<string, string> = {};
      for (const a of m[4]!.matchAll(/([^\s=]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g)) attrs[local(a[1]!)] = decode(a[2] ?? a[3] ?? '');
      const node: XNode = { name: local(m[3]), text: '', attrs, children: [] };
      top.children.push(node);
      if (m[5] !== '/') {
        stack.push(node);
        if (++depth > 64) throw new StatementParseError('za gleboko zagniezdzony XML');
      }
    } else if (m[6] !== undefined) top.text += decode(m[6]);
  }
  if (stack.length !== 1) throw new StatementParseError('niedomkniety XML');
  const first = root.children[0];
  if (!first) throw new StatementParseError('pusty XML');
  return first;
}

/** Pierwszy potomek po sciezce np. "Acct/Id/IBAN". */
export function pick(n: XNode | undefined, path: string): XNode | undefined {
  let cur: XNode | undefined = n;
  for (const seg of path.split('/')) {
    cur = cur?.children.find((c) => c.name === seg);
    if (!cur) return undefined;
  }
  return cur;
}
export const txt = (n: XNode | undefined, path: string): string => pick(n, path)?.text.trim() ?? '';
export const all = (n: XNode | undefined, name: string): XNode[] => n?.children.filter((c) => c.name === name) ?? [];
