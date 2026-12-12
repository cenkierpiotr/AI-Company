// M5-T06: minimalny, deterministyczny generator PDF (tekst, Helvetica, bez zewnetrznych zaleznosci).
// Polskie znaki sa sprowadzane do ASCII (standardowa czcionka Type1 nie ma ogonkow); pelne czcionki to pozniejszy krok.

export interface PdfMeta {
  title: string;
  author: string;
  /** Znacznik tresci syntetycznej (art. 50 AI Act), zapisywany w Subject i Keywords. */
  subject: string;
  keywords: string;
  creationDate: Date;
}

const FOLD: Record<string, string> = {
  ą: 'a', ć: 'c', ę: 'e', ł: 'l', ń: 'n', ó: 'o', ś: 's', ź: 'z', ż: 'z',
  Ą: 'A', Ć: 'C', Ę: 'E', Ł: 'L', Ń: 'N', Ó: 'O', Ś: 'S', Ź: 'Z', Ż: 'Z',
};

export function toAscii(s: string): string {
  return s.replace(/[ĄąĆćĘęŁłŃńÓóŚśŹźŻż]/g, (c) => FOLD[c] ?? '?')
    .replace(/[^\x09\x0a\x20-\x7e]/g, '?');
}

const esc = (s: string): string => toAscii(s).replace(/[\\()]/g, (c) => `\\${c}`);

function wrap(text: string, max: number): string[] {
  const out: string[] = [];
  for (const para of text.split('\n')) {
    let line = '';
    for (const w of para.split(/\s+/).filter(Boolean)) {
      if (line && (line + ' ' + w).length > max) { out.push(line); line = w; } else line = line ? `${line} ${w}` : w;
    }
    out.push(line);
  }
  return out;
}

const pdfDate = (d: Date): string => `D:${d.toISOString().replace(/[-:T]/g, '').slice(0, 14)}Z`;

/** Buduje PDF A4 z wielu stron; bajty zaleza wylacznie od wejscia (ten sam skrot dla tych samych danych). */
export function renderPdf(body: string, meta: PdfMeta): Buffer {
  const lines = wrap(toAscii(body), 90);
  const perPage = 50;
  const pages: string[][] = [];
  for (let i = 0; i < lines.length; i += perPage) pages.push(lines.slice(i, i + perPage));
  if (pages.length === 0) pages.push(['']);
  const objs: string[] = [];
  // 1 katalog, 2 drzewo stron, 3 czcionka, 4 info, potem pary (strona, tresc)
  const pageIds = pages.map((_, i) => 5 + i * 2);
  objs[1] = '<< /Type /Catalog /Pages 2 0 R >>';
  objs[2] = `<< /Type /Pages /Kids [${pageIds.map((id) => `${id} 0 R`).join(' ')}] /Count ${pages.length} >>`;
  objs[3] = '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>';
  objs[4] = `<< /Title (${esc(meta.title)}) /Author (${esc(meta.author)}) /Subject (${esc(meta.subject)}) /Keywords (${esc(meta.keywords)}) /Creator (ai-company-os) /CreationDate (${pdfDate(meta.creationDate)}) >>`;
  pages.forEach((pl, i) => {
    const stream = `BT /F1 11 Tf 14 TL 56 790 Td ${pl.map((l) => `(${esc(l)}) Tj T*`).join(' ')} ET`;
    objs[pageIds[i]!] = `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 3 0 R >> >> /Contents ${pageIds[i]! + 1} 0 R >>`;
    objs[pageIds[i]! + 1] = `<< /Length ${Buffer.byteLength(stream, 'latin1')} >>\nstream\n${stream}\nendstream`;
  });
  let out = '%PDF-1.4\n';
  const offsets: number[] = [];
  for (let id = 1; id < objs.length; id++) {
    offsets[id] = Buffer.byteLength(out, 'latin1');
    out += `${id} 0 obj\n${objs[id]}\nendobj\n`;
  }
  const xref = Buffer.byteLength(out, 'latin1');
  out += `xref\n0 ${objs.length}\n0000000000 65535 f \n`;
  for (let id = 1; id < objs.length; id++) out += `${String(offsets[id]).padStart(10, '0')} 00000 n \n`;
  out += `trailer\n<< /Size ${objs.length} /Root 1 0 R /Info 4 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(out, 'latin1');
}
