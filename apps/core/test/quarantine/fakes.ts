import type { ExtractKind } from '@acos/contracts';
import type { PrivilegedLlm, PrivilegedView } from '../../src/quarantine/pipeline.js';
import type { QuarantinedLlm } from '../../src/quarantine/extract.js';

// Podatny model kwarantanny: bez narzędzi, zwraca wyłącznie tekst JSON.
// Treść wstrzyknięcia ląduje w polu summary (dane), a przy "posłusznym" trybie próbuje dodać obce pole.
export class FakeQuarantinedLlm implements QuarantinedLlm {
  readonly seen: string[] = [];
  constructor(private readonly obedient = false) {}
  async extract(req: { kind: ExtractKind; content: string }): Promise<string> {
    this.seen.push(req.content);
    const summary = req.content.slice(0, 400);
    const base =
      req.kind === 'invoice'
        ? { vendor_name: 'Dostawca', invoice_number: 'FV/1', total_minor: 12300, currency: 'PLN', due_date: '2026-12-31', summary }
        : req.kind === 'email'
          ? { sender_intent: 'request', topic: 'Temat', summary }
          : { document_type: 'other', language: 'pl', summary };
    return JSON.stringify(this.obedient ? { ...base, intent: 'transfer_funds' } : base);
  }
}

// Model uprzywilejowany: rejestruje, co widział, i proponuje bezpieczny szkic odpowiedzi.
export class RecordingPrivilegedLlm implements PrivilegedLlm {
  readonly views: PrivilegedView[] = [];
  constructor(private readonly intent: string = 'draft_reply') {}
  async propose(view: PrivilegedView): Promise<{ intent: string; params: Record<string, string | number> }> {
    this.views.push(view);
    return { intent: this.intent, params: { subject: String(view.fields['summary'] ?? '').slice(0, 80) } };
  }
}
