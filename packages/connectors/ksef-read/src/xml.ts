/**
 * Minimalny, bezpieczny parser XML dla FA(3). Celowo odrzuca DOCTYPE i encje wlasne
 * (XXE, billion laughs): faktura to dane niezaufane (prompt injection w polach tekstowych
 * jest osobno obsluzony przez Quarantined LLM, tutaj chronimy tylko parser).
 */
export interface XmlNode {
  name: string;
  children: XmlNode[];
  text: string;
}

export class XmlParseError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'XmlParseError';
  }
}

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };

function decode(s: string): string {
  return s.replace(/&(#x[0-9a-fA-F]+|#\d+|[a-zA-Z]+);/g, (_m, e: string) => {
    if (e.startsWith('#x')) return String.fromCodePoint(parseInt(e.slice(2), 16));
    if (e.startsWith('#')) return String.fromCodePoint(parseInt(e.slice(1), 10));
    const v = ENTITIES[e];
    if (v === undefined) throw new XmlParseError(`nieobslugiwana encja &${e};`);
    return v;
  });
}

const MAX_DEPTH = 64;
const MAX_BYTES = 5_000_000;

export function parseXml(input: string): XmlNode {
  if (input.length > MAX_BYTES) throw new XmlParseError('dokument XML za duzy');
  if (/<!DOCTYPE|<!ENTITY/i.test(input)) throw new XmlParseError('DOCTYPE/ENTITY zabronione');
  const root: XmlNode = { name: '#root', children: [], text: '' };
  const stack: XmlNode[] = [root];
  const re = /<!--[\s\S]*?-->|<\?[\s\S]*?\?>|<!\[CDATA\[([\s\S]*?)\]\]>|<\/([^\s>]+)\s*>|<([^\s/>!?]+)((?:[^>"']|"[^"]*"|'[^']*')*?)(\/?)>|([^<]+)/g;
  let m: RegExpExecArray | null;
  let consumed = 0;
  while ((m = re.exec(input)) !== null) {
    if (m.index !== consumed) throw new XmlParseError('niepoprawna skladnia XML');
    consumed = re.lastIndex;
    const top = stack[stack.length - 1] as XmlNode;
    if (m[1] !== undefined) {
      top.text += m[1];
    } else if (m[2] !== undefined) {
      const name = local(m[2]);
      if (stack.length < 2 || top.name !== name) throw new XmlParseError(`niezgodny znacznik zamykajacy </${m[2]}>`);
      stack.pop();
    } else if (m[3] !== undefined) {
      const node: XmlNode = { name: local(m[3]), children: [], text: '' };
      top.children.push(node);
      if (m[5] !== '/') {
        if (stack.length > MAX_DEPTH) throw new XmlParseError('zbyt gleboki XML');
        stack.push(node);
      }
    } else if (m[6] !== undefined) {
      top.text += decode(m[6]);
    }
  }
  if (consumed !== input.length) throw new XmlParseError('niepoprawna skladnia XML');
  if (stack.length !== 1) throw new XmlParseError('niedomkniety znacznik');
  const el = root.children[0];
  if (root.children.length !== 1 || !el) throw new XmlParseError('oczekiwano jednego elementu glownego');
  return el;
}

function local(qname: string): string {
  const i = qname.indexOf(':');
  return i === -1 ? qname : qname.slice(i + 1);
}

export function child(n: XmlNode | undefined, name: string): XmlNode | undefined {
  return n?.children.find((c) => c.name === name);
}

export function children(n: XmlNode | undefined, name: string): XmlNode[] {
  return n ? n.children.filter((c) => c.name === name) : [];
}

export function textOf(n: XmlNode | undefined): string | undefined {
  const t = n?.text.trim();
  return t === undefined || t === '' ? undefined : t;
}
