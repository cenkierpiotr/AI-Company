// Kanoniczny tekst szkicu: dokładnie to, co zobaczy odbiorca (WYSIWYA). Czysta funkcja, bez LLM.
type Payload = Record<string, unknown>;

const str = (v: unknown): string => (typeof v === 'string' ? v : v === undefined || v === null ? '' : typeof v === 'object' ? JSON.stringify(v) : String(v));

export function addressList(v: unknown): string[] {
  if (Array.isArray(v)) return v.map(str).filter((s) => s !== '');
  const s = str(v);
  return s === '' ? [] : [s];
}

export function formatAmount(amount: unknown, currency: unknown): string {
  const n = typeof amount === 'number' ? amount : Number(str(amount));
  const a = Number.isFinite(n) ? n.toFixed(2) : str(amount);
  const c = str(currency);
  return c ? `${a} ${c}` : a;
}

export function renderDraft(type: string, payload: Payload): string {
  if (/^intent\.email\./.test(type)) {
    const lines = [`Do: ${addressList(payload['to']).join(', ')}`];
    const cc = addressList(payload['cc']);
    if (cc.length > 0) lines.push(`DW: ${cc.join(', ')}`);
    lines.push(`Temat: ${str(payload['subject'])}`, '', str(payload['body']));
    return lines.join('\n');
  }
  if (/^intent\.payment\./.test(type)) {
    return [
      `Odbiorca: ${str(payload['recipient'])}`,
      `IBAN: ${str(payload['iban'])}`,
      `Kwota: ${formatAmount(payload['amount'], payload['currency'])}`,
      `Tytuł: ${str(payload['title'])}`,
    ].join('\n');
  }
  if (/^intent\.task\./.test(type)) {
    return [`Tytuł: ${str(payload['title'])}`, `Termin: ${str(payload['due'])}`, '', str(payload['description'])].join('\n');
  }
  return Object.entries(payload)
    .map(([k, v]) => `${k}: ${str(v)}`)
    .join('\n');
}
