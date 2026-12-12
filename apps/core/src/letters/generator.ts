import { createHash } from 'node:crypto';
import type { Clock } from '@acos/contracts';
import type { BlobPort } from '../documents/sign.js';
import type { Actor, DocumentService, Fail } from '../documents/service.js';
import type { DocumentRecord } from '../documents/repo.js';
import type { WorkflowStepSpec } from '../documents/workflow.js';
import { AI_FOOTER_TEXT } from '../templates/ai-label.js';
import { renderPdf } from './pdf.js';

// M5-T06: pismo z szablonu tekstowego. Stopka AI jest doklejana ZAWSZE przez kod, nie przez szablon,
// wiec edycja szablonu nie moze jej usunac. Metadane PDF niosa znacznik art. 50 AI Act i autora.

export const AI_ACT_MARK = 'Tresc syntetyczna wygenerowana przez system AI (art. 50 AI Act)';

export interface LetterInput {
  actor: Actor;
  /** Szablon z placeholderami {{nazwa}}; nieznane placeholdery znikaja, wartosci nie sa ponownie interpretowane. */
  template: string;
  vars: Record<string, string>;
  title: string;
  docType: string;
  orgUnitId: string | null;
  retentionClass: string;
  steps: WorkflowStepSpec[];
  /** Kto sporzadzil tresc: czlowiek lub oznaczony agent (wlascicielem dokumentu zawsze jest czlowiek). */
  author: { kind: 'human' | 'agent'; id: string };
  correlationId: string;
}

export interface LetterResult {
  document: DocumentRecord;
  pdf: Buffer;
  sha256: string;
  blobKey: string;
}

export function renderLetterText(template: string, vars: Record<string, string>): string {
  const body = template.replace(/\{\{([a-z_]+)\}\}/g, (_w, k: string) => vars[k] ?? '');
  // Stopka stala: usuwamy ewentualne kopie z tresci i dokladamy dokladnie jedna na koncu.
  return `${body.split(AI_FOOTER_TEXT.trim()).join('').trimEnd()}${AI_FOOTER_TEXT}`;
}

export class LetterGenerator {
  constructor(private readonly d: { svc: DocumentService; blobs: BlobPort; clock: Clock }) {}

  async generate(i: LetterInput): Promise<({ ok: true } & LetterResult) | Fail> {
    const text = renderLetterText(i.template, i.vars);
    const author = i.author.kind === 'agent' ? `agent AI ${i.author.id}` : `czlowiek ${i.author.id}`;
    const pdf = renderPdf(text, {
      title: i.title, author, subject: AI_ACT_MARK, keywords: `ai-generated;author-kind=${i.author.kind}`,
      creationDate: this.d.clock.now(),
    });
    const sha256 = createHash('sha256').update(pdf).digest('hex');
    const blobKey = `letters/${sha256}.pdf`;
    const created = await this.d.svc.create({
      actor: i.actor, docType: i.docType, title: i.title, classification: 'internal', orgUnitId: i.orgUnitId,
      retentionClass: i.retentionClass, file: { filePath: blobKey, checksumSha256: sha256 }, steps: i.steps,
      correlationId: i.correlationId,
    });
    if (!created.ok) return created;
    await this.d.blobs.put(blobKey, pdf);
    return { ok: true, document: created.document, pdf, sha256, blobKey };
  }
}
