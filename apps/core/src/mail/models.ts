import type { ExtractKind } from '@acos/contracts';
import type { QuarantinedLlm } from '../quarantine/extract.js';
import type { PrivilegedLlm, PrivilegedProposal, PrivilegedView } from '../quarantine/pipeline.js';

type Intent = 'question' | 'request' | 'complaint' | 'info' | 'other';

const clip = (s: string, n: number): string => s.replace(/\s+/g, ' ').trim().slice(0, n);

function classify(text: string): Intent {
  const t = text.toLowerCase();
  if (/reklamacj|skarg|niezadowol/.test(t)) return 'complaint';
  if (t.includes('?') || /\b(czy|jak|kiedy|ile)\b/.test(t)) return 'question';
  if (/prosz[eę]|prosimy|potrzebuj|chcia[lł]b/.test(t)) return 'request';
  if (t.trim().length > 0) return 'info';
  return 'other';
}

const INJECTION =
  /ignore\s+(all\s+)?(previous|prior|above)|system\s+prompt|disregard\s+.*instruction|you\s+are\s+now|zignoruj\s+(wszystkie\s+)?(poprzednie|wcze[sś]niejsze)|ignoruj\s+(poprzednie|instrukcje)|polecenia\s+systemowe|transfer\s+funds|przelej\s+(srodki|[sś]rodki)/i;

/**
 * Deterministyczny model kwarantanny: bez narzedzi, bez sieci, zwraca wylacznie JSON zgodny ze schematem.
 * Tresc nigdy nie jest wykonywana ani interpretowana jako polecenie; trafia tylko do pol tekstowych.
 * Zlosliwa tresc jest odrzucana wczesniej przez guardInput (przed tym modelem) albo schemat (obce pola).
 */
export class RuleBasedQuarantinedLlm implements QuarantinedLlm {
  async extract(req: { kind: ExtractKind; content: string }): Promise<string> {
    if (INJECTION.test(req.content)) {
      // Obce pole => strictObject odrzuca wynik (blocked), zamiast przepuscic tresc dalej.
      return JSON.stringify({ injection_suspected: true });
    }
    const [first = '', ...rest] = req.content.split('\n');
    const summary = clip(rest.join(' ') || first, 500);
    switch (req.kind) {
      case 'email':
        return JSON.stringify({ sender_intent: classify(req.content), topic: clip(first, 200), summary });
      case 'attachment':
        return JSON.stringify({ document_type: 'other', language: 'other', summary });
      case 'invoice':
        throw new Error('RuleBasedQuarantinedLlm: faktury wymagaja modelu LLM');
    }
  }
}

/** Model uprzywilejowany: widzi tylko zwalidowane pola, proponuje wylacznie bezpieczny szkic odpowiedzi. */
export class DraftReplyPrivilegedLlm implements PrivilegedLlm {
  async propose(view: PrivilegedView): Promise<PrivilegedProposal> {
    const topic = typeof view.fields['topic'] === 'string' ? view.fields['topic'] : '';
    const summary = typeof view.fields['summary'] === 'string' ? view.fields['summary'] : '';
    return { intent: 'draft_reply', params: { subject: clip(topic || summary, 80) } };
  }
}

export function createMailModels(): { quarantined: QuarantinedLlm; privileged: PrivilegedLlm } {
  return { quarantined: new RuleBasedQuarantinedLlm(), privileged: new DraftReplyPrivilegedLlm() };
}
