// Konwencja tematow NATS (spec sekcja 9). Tematy buduje sie wylacznie helperami stad.
const SEGMENT = /^[a-z][a-z0-9_]*$/;

export const AUDIT_SUBJECT = 'audit';
export const DLQ_GUARDRAILS = 'dlq.guardrails';
export const DLQ_INTENT = 'dlq.intent';
// Typy intencji (koperta.type) uzywane w mapowaniu kategorii zatwierdzen i danych demo.
export const INTENT_INTERNAL_SEND = 'intent.internal.send';
export const INTENT_EMAIL_DRAFT_NEW = 'intent.email.draft_new';
export const INTENT_EMAIL_DRAFT_REPLY = 'intent.email.draft_reply';
export const INTENT_PAYMENT_PREPARE = 'intent.payment.prepare';
export const INTENT_TASK_CREATE = 'intent.task.create';
export const INTENT_KSEF_SEND = 'intent.ksef.send';
export const INTENT_TAX_FILE = 'intent.tax.file';
export const INTENT_PUBLICATION_PUBLISH = 'intent.publication.publish';
export const INTENT_CONTRACT_DRAFT = 'intent.contract.draft';
export const INTENT_HR_HIRE = 'intent.hr.hire';
export const INTENT_DATA_DELETE = 'intent.data.delete';
export const INTENT_KB_TAG = 'intent.kb.tag';
export const EVT_TASK_STEP = 'evt.task.step';
// Wiadomosc wewnetrzna (M2-T05): koperta z causation_depth; produkuje ja wylacznie core po przejsciu policy.
export const EVT_INTERNAL_MESSAGE = 'evt.internal.message';
export const EVT_APPROVAL_DECIDED = 'evt.approval.decided';
// Filtr durable consumera strumienia INTENT (wszystkie intencje agentow).
export const INTENT_FILTER_SUBJECT = 'intent.>';
// Filtr konsumenta silnika procesow (wszystkie zdarzenia domenowe) i zdarzenia plastra sprzedaz -> gotowka.
export const EVT_FILTER_SUBJECT = 'evt.>';
export const EVT_LEAD_RECEIVED = 'evt.lead.received';
export const EVT_ORDER_PLACED = 'evt.order.placed';
// Konektory IN (sklepy, poczta): zdarzenia przychodzace z zewnatrz, zawsze taint=untrusted.
export const EVT_ORDER_RECEIVED = 'evt.order.received';
export const EVT_MAIL_RECEIVED = 'evt.mail.received';
export const EVT_SMS_DLR = 'evt.sms.dlr';

// Jedyny dozwolony ksztalt tematu: audit | dlq.<x> | (evt|cmd|intent).<a>.<b>.
export const SUBJECT_PATTERN =
  /^(?:audit|dlq\.[a-z][a-z0-9_]*|(?:evt|cmd|intent)\.[a-z][a-z0-9_]*\.[a-z][a-z0-9_]*)$/;

function seg(value: string, label: string): string {
  if (!SEGMENT.test(value)) throw new Error(`Niepoprawny segment tematu (${label}): ${JSON.stringify(value)}`);
  return value;
}

export const evtSubject = (domain: string, type: string): string =>
  `evt.${seg(domain, 'domena')}.${seg(type, 'typ')}`;
export const cmdSubject = (service: string, action: string): string =>
  `cmd.${seg(service, 'serwis')}.${seg(action, 'akcja')}`;
export const intentSubject = (domain: string, action: string): string =>
  `intent.${seg(domain, 'domena')}.${seg(action, 'akcja')}`;

export type ParsedSubject =
  | { kind: 'audit' }
  | { kind: 'dlq'; scope: string }
  | { kind: 'evt' | 'cmd' | 'intent'; scope: string; name: string };

export function parseSubject(subject: string): ParsedSubject | undefined {
  if (!SUBJECT_PATTERN.test(subject)) return undefined;
  const [kind, scope, name] = subject.split('.') as [string, string | undefined, string | undefined];
  if (kind === 'audit') return { kind: 'audit' };
  if (kind === 'dlq') return { kind: 'dlq', scope: scope! };
  return { kind: kind as 'evt' | 'cmd' | 'intent', scope: scope!, name: name! };
}

export type ActorKind = 'human' | 'agent' | 'system';
export type PublishCheck = { ok: true } | { ok: false; reason: string };

// M0: egzekucja w core (ACL NATS dopiero w M1-T04).
// agent: tylko intent.* oraz evt.task.step; cmd.* produkuje wylacznie system (policy-engine).
export function checkPublishAllowed(actor: ActorKind, subject: string): PublishCheck {
  const p = parseSubject(subject);
  if (!p) return { ok: false, reason: `Temat poza konwencja: ${subject}` };
  const deny = (reason: string): PublishCheck => ({ ok: false, reason });
  switch (actor) {
    case 'agent':
      if (p.kind === 'intent' || subject === EVT_TASK_STEP) return { ok: true };
      return deny(`Agent publikuje wylacznie intent.* i ${EVT_TASK_STEP}, nie ${subject}`);
    case 'system':
      return p.kind === 'intent' ? deny('Intencje publikuja agenci, nie system') : { ok: true };
    case 'human':
      if (p.kind === 'cmd' || p.kind === 'audit' || p.kind === 'dlq') {
        return deny(`Czlowiek nie publikuje bezposrednio na ${subject}`);
      }
      return { ok: true };
  }
}
