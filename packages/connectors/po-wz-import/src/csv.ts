// Dekodowanie i parsowanie CSV (RFC 4180: cudzyslowy, podwojony cudzyslow, nowe linie w polach).
export type Cell = { text: string; numeric: boolean };
export type Encoding = 'utf-8' | 'windows-1250' | 'auto';
export type Delimiter = ',' | ';' | '\t' | '|' | 'auto';

export function decodeText(buf: Uint8Array, encoding: Encoding): string {
  let text: string;
  if (encoding === 'utf-8') {
    text = new TextDecoder('utf-8').decode(buf);
  } else if (encoding === 'windows-1250') {
    text = new TextDecoder('windows-1250').decode(buf);
  } else {
    try {
      text = new TextDecoder('utf-8', { fatal: true }).decode(buf);
    } catch {
      text = new TextDecoder('windows-1250').decode(buf);
    }
  }
  return text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
}

/** Wybiera separator po pierwszej linii (poza cudzyslowami): najczestszy z , ; tab |. */
export function sniffDelimiter(text: string): Exclude<Delimiter, 'auto'> {
  const firstLine = text.split(/\r?\n/, 1)[0] ?? '';
  let best: Exclude<Delimiter, 'auto'> = ',';
  let bestCount = 0;
  for (const d of [',', ';', '\t', '|'] as const) {
    let inQ = false;
    let n = 0;
    for (const ch of firstLine) {
      if (ch === '"') inQ = !inQ;
      else if (ch === d && !inQ) n++;
    }
    if (n > bestCount) {
      best = d;
      bestCount = n;
    }
  }
  return best;
}

export function parseCsv(text: string, delimiter: Delimiter): Cell[][] {
  const d = delimiter === 'auto' ? sniffDelimiter(text) : delimiter;
  const rows: Cell[][] = [];
  let row: Cell[] = [];
  let field = '';
  let inQ = false;
  const pushField = (): void => {
    row.push({ text: field, numeric: false });
    field = '';
  };
  const pushRow = (): void => {
    pushField();
    rows.push(row);
    row = [];
  };
  for (let i = 0; i < text.length; i++) {
    const ch = text[i] as string;
    if (inQ) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i++;
        } else inQ = false;
      } else field += ch;
    } else if (ch === '"' && field === '') inQ = true;
    else if (ch === d) pushField();
    else if (ch === '\n') pushRow();
    else if (ch === '\r') {
      if (text[i + 1] === '\n') i++;
      pushRow();
    } else field += ch;
  }
  if (inQ) throw new Error('CSV: niedomkniety cudzyslow');
  if (field !== '' || row.length > 0) pushRow();
  return rows;
}
