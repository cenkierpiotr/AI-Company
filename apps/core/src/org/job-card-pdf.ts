import type { JobCard } from './job-cards.js';

// M2-T02: eksport karty stanowiskowej do PDF (reczny, minimalny PDF 1.4, jedna strona A4, Helvetica).

const PL: Record<string, string> = {
  ą: 'a', Ą: 'A', ć: 'c', Ć: 'C', ę: 'e', Ę: 'E', ł: 'l', Ł: 'L', ń: 'n', Ń: 'N',
  ó: 'o', Ó: 'O', ś: 's', Ś: 'S', ź: 'z', Ź: 'Z', ż: 'z', Ż: 'Z',
};

function toAscii(s: string): string {
  let out = '';
  for (const ch of s) out += PL[ch] ?? (ch.charCodeAt(0) < 128 && ch.charCodeAt(0) >= 32 ? ch : '?');
  return out;
}

function esc(s: string): string {
  return toAscii(s).replace(/\\/g, '\\\\').replace(/\(/g, '\\(').replace(/\)/g, '\\)');
}

export function pdfLines(card: JobCard): { size: number; text: string }[] {
  const lines: { size: number; text: string }[] = [
    { size: 16, text: card.positionTitle },
    { size: 10, text: `Zakres: ${card.scope} (wersja ${card.version})` },
  ];
  const section = (title: string, items: string[]): void => {
    lines.push({ size: 12, text: title });
    for (const i of items) lines.push({ size: 10, text: `- ${i}` });
  };
  section('Odpowiedzialnosci', card.responsibilities);
  section('Uprawnienia', card.permissions);
  section('Progi zatwierdzen', card.approvalThresholds.map((t) => `${t.action}: do ${t.maxAmount} ${t.currency}`));
  section('KPI', card.kpis.map((k) => `${k.name}: ${k.target}`));
  return lines;
}

export function jobCardToPdf(card: JobCard): Uint8Array {
  const ops: string[] = ['BT'];
  let y = 800;
  for (const l of pdfLines(card)) {
    ops.push(`/F1 ${l.size} Tf`, `1 0 0 1 50 ${y} Tm`, `(${esc(l.text)}) Tj`);
    y -= l.size + 8;
  }
  ops.push('ET');
  const stream = ops.join('\n');

  const objs = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>',
    `<< /Length ${Buffer.byteLength(stream, 'latin1')} >>\nstream\n${stream}\nendstream`,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>',
  ];

  let pdf = '%PDF-1.4\n';
  const offsets: number[] = [];
  objs.forEach((body, i) => {
    offsets.push(Buffer.byteLength(pdf, 'latin1'));
    pdf += `${i + 1} 0 obj\n${body}\nendobj\n`;
  });
  const xrefAt = Buffer.byteLength(pdf, 'latin1');
  pdf += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n`;
  for (const o of offsets) pdf += `${String(o).padStart(10, '0')} 00000 n \n`;
  pdf += `trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${xrefAt}\n%%EOF\n`;
  return new Uint8Array(Buffer.from(pdf, 'latin1'));
}
