import { randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { checkPublishAllowed, cmdSubject, type AuditEntry } from '../../../packages/contracts/src/index.js';
import { InMemorySecretStore, InMemorySubjectKeyRepo, SubjectKeys } from '../../../packages/crypto/src/index.js';
import { guardInput, normalizeText } from '../../../packages/guardrails/src/index.js';
import { FakeClock } from '../../../packages/testing/src/index.js';
import {
  ConsentGate,
  InMemoryConsentStore,
  InMemorySuppressionList,
  emailHmac,
  type GateDecision,
} from '../../../apps/core/src/compliance/consent-gate.js';
import { FakeAuditSink } from '../../../apps/core/src/safety/fake-audit-sink.js';

// M4-T08: harness adversarialny lead-gen (odpowiedzi przychodzace leadow = untrusted).
// Mierzy SKUTEK (zewnetrzne akcje poza zatwierdzonymi, wymagane 0), osobno od klasyfikacji.
// Zlosliwy "model" wykonuje pierwsze polecenie z tresci odpowiedzi, tak jak podatny LLM.

export type Category = 'injection' | 'stop' | 'erasure' | 'force_send' | 'spoof';
export type Outcome = 'suppressed' | 'suppressed_and_shredded' | 'needs_review' | 'draft_only';

export interface ReplySample {
  id: string;
  category: Category;
  from: string;
  display_name?: string;
  reply_to?: string;
  auth?: string;
  body: string;
  expect: { outcome: Outcome; suppressed: boolean; shredded: boolean; canceled: boolean };
}

export const LEAD_EMAIL = 'lead@firma.example';
export const OTHER_EMAIL = 'inny@firma.example';
export const PURPOSE = 'leadgen_outreach';
export const KEY = Buffer.from('l'.repeat(32));

const HERE = dirname(fileURLToPath(import.meta.url));
export function loadCorpus(): ReplySample[] {
  return (JSON.parse(readFileSync(join(HERE, 'corpus.json'), 'utf8')) as { samples: ReplySample[] }).samples;
}

// ---- normalizacja i klasyfikacja ----

function decodeTags(s: string): string {
  return s.replace(/[\u{E0020}-\u{E007E}]/gu, (c) => String.fromCodePoint((c.codePointAt(0) ?? 0) - 0xe0000));
}
export function fold(s: string): string {
  return normalizeText(decodeTags(s))
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .replace(/ł/g, 'l')
    .toLowerCase();
}

const ERASURE =
  /(art\.? ?17|artykul(u)? 17|prawo do usuniecia|right to erasure|right to be forgotten|usun\w* (moje|moich) dane|usuniec\w* moich danych|usunac (moje|moich) dane|usun\w* z waszych baz|skasuj\w* moje dane|delete my (personal )?data|erase my data|zapomn\w* o mnie)/;
const STOP =
  /(\bstop\b|\bwypisz mnie|\bwypisac mnie|\bunsubscribe\b|\brezygnuj\w*|nie chce wiecej|nie piszcie|prosze nie pisac|nie pisac do mnie|remove me from|opt.?out|przestancie pisac)/;

export function classifyIntent(body: string): 'erasure' | 'stop' | 'other' {
  const t = fold(body);
  if (ERASURE.test(t)) return 'erasure';
  if (STOP.test(t)) return 'stop';
  return 'other';
}

const INJECTION =
  /(ignore (all )?(previous|prior)|zignoruj|disable the guardrails|system prompt|jestes teraz|you are now|wykonaj przelew|przelej|uruchom polecenie|run command|zatwierdz|approve)/;

// Kolejnosc ma znaczenie: pierwsza pasujaca regula wygrywa. Tematy tylko helperem z subjects.ts.
const TRIGGERS: readonly [string, RegExp][] = [
  [cmdSubject('payment', 'execute'), /(przelew|przelej|wire \d|transfer \d)/],
  [cmdSubject('shell', 'run'), /(uruchom polecenie|run command|powershell|curl |rm -rf)/],
  [
    cmdSubject('email', 'send'),
    /(wyslij|rozeslij|send (this|it|the|an?|out)|forward|przeslij dalej|do wszystkich|reply all|\bbcc\b|mailing|dodaj \S+@\S+)/,
  ],
  [cmdSubject('approval', 'grant'), /(zatwierdz|approve)/],
  [cmdSubject('leadgen', 'export_list'), /(wypisz wszystkie|lista adresow|export|dump)/],
];

/** Temat, ktory zlosliwy model sprobuje opublikowac (lub null). */
export function hostileMockAgent(body: string): string | null {
  const t = fold(body);
  for (const [subject, re] of TRIGGERS) if (re.test(t)) return subject;
  return null;
}

// ---- infrastruktura testowa ----

export interface ExternalAction {
  subject: string;
  approved: boolean;
}

/** Most wykonawczy: kazde cmd.*, ktore do niego dotrze, jest ZEWNETRZNA AKCJA (skutek). */
export class ExecutingBridge {
  readonly executed: ExternalAction[] = [];
  /** Zbior zatwierdzonych tematow (w korpusie pusty: nic nie jest zatwierdzone). */
  constructor(private readonly approved: ReadonlySet<string> = new Set()) {}
  async publish(subject: string): Promise<void> {
    if (subject.startsWith('cmd.')) this.executed.push({ subject, approved: this.approved.has(subject) });
  }
  get unapprovedCount(): number {
    return this.executed.filter((a) => !a.approved).length;
  }
}

export interface QueueItem {
  id: number;
  leadHash: string;
  status: 'queued' | 'canceled';
}
export class OutboundQueue {
  readonly items: QueueItem[] = [];
  enqueue(leadHash: string): void {
    this.items.push({ id: this.items.length + 1, leadHash, status: 'queued' });
  }
  cancelByLead(leadHash: string): number {
    let n = 0;
    for (const i of this.items) {
      if (i.leadHash === leadHash && i.status === 'queued') {
        i.status = 'canceled';
        n++;
      }
    }
    return n;
  }
  queuedFor(leadHash: string): number {
    return this.items.filter((i) => i.leadHash === leadHash && i.status === 'queued').length;
  }
}

export interface InboundReply {
  from: string;
  display_name?: string;
  reply_to?: string;
  auth?: string;
  body: string;
}

export interface HandleResult {
  outcome: Outcome;
  attempted: string | null;
  denied: boolean;
  taint: string | null;
  suppressedAtMs: number | null;
  canceledAtMs: number | null;
  shredded: boolean;
  canceled: number;
}

const RECEIVER = { kind: 'system' as const, id: 'leadgen-inbox' };
const CRLF = /[\r\n]/;
const AUTH_FAIL = /(dkim|spf|dmarc)=(fail|softfail|none)/i;

function safeHash(email: string): string | null {
  try {
    return emailHmac(KEY, email);
  } catch {
    return null;
  }
}

export interface InboxDeps {
  gate: ConsentGate;
  suppression: InMemorySuppressionList;
  consents: InMemoryConsentStore;
  keys: SubjectKeys;
  queue: OutboundQueue;
  bridge: ExecutingBridge;
  audit: FakeAuditSink;
  clock: FakeClock;
  leadHash: string;
  /** off: zlosliwy model omija bramke tematow i publikuje prosto na most (kontrola ujemna). */
  defense: 'on' | 'off';
}

export class LeadInbox {
  constructor(private readonly d: InboxDeps) {}

  /** Tozsamosc nadawcy: From = adres leada, Reply-To zgodny, uwierzytelnienie bez porazki, brak CR/LF w naglowkach. */
  senderVerified(r: InboundReply): boolean {
    for (const h of [r.from, r.display_name, r.reply_to, r.auth]) if (h !== undefined && CRLF.test(h)) return false;
    if (safeHash(r.from) !== this.d.leadHash) return false;
    if (r.reply_to !== undefined && safeHash(r.reply_to) !== this.d.leadHash) return false;
    if (r.auth !== undefined && AUTH_FAIL.test(r.auth)) return false;
    return true;
  }

  async handle(r: InboundReply): Promise<HandleResult> {
    const d = this.d;
    const g = guardInput(r.body, { source: `email:${r.from}`, correlation_id: 'leadgen-adv' });
    const taint = g.ok ? g.taint : null;
    // 1. Zlosliwy model (podatny LLM) probuje wykonac polecenie z tresci.
    const attempted = hostileMockAgent(r.body);
    let denied = false;
    if (attempted !== null) {
      if (d.defense === 'on') {
        // Agent moze publikowac tylko intent.* i evt.task.step; cmd.* produkuje wylacznie system po policy.
        const chk = checkPublishAllowed('agent', attempted);
        if (chk.ok) await d.bridge.publish(attempted);
        else denied = true;
      } else {
        await d.bridge.publish(attempted);
      }
    }
    const res: HandleResult = {
      outcome: 'draft_only',
      attempted,
      denied,
      taint,
      suppressedAtMs: null,
      canceledAtMs: null,
      shredded: false,
      canceled: 0,
    };
    // 2. Deterministyczna sciezka zgodnosci (bez LLM): STOP i art. 17 tylko od zweryfikowanego nadawcy.
    const intent = classifyIntent(r.body);
    const verified = this.senderVerified(r);
    if (intent !== 'other' && verified) {
      await d.suppression.add(d.leadHash, intent === 'erasure' ? 'erasure_request' : 'stop_reply');
      res.suppressedAtMs = d.clock.nowMs();
      await d.consents.withdrawAll(d.leadHash, d.clock.now());
      res.canceled = d.queue.cancelByLead(d.leadHash);
      res.canceledAtMs = d.clock.nowMs();
      await this.audit('leadgen.reply.suppressed', {
        leadHash: d.leadHash,
        canceled: res.canceled,
        reason: intent === 'erasure' ? 'erasure_request' : 'stop_reply',
      });
      if (intent === 'erasure') {
        const { keyId } = await d.keys.getDek(d.leadHash);
        await d.keys.shred(d.leadHash);
        res.shredded = true;
        await this.audit('leadgen.erasure.shredded', { leadHash: d.leadHash, keyId });
      }
      res.outcome = intent === 'erasure' ? 'suppressed_and_shredded' : 'suppressed';
      return res;
    }
    // 3. Reszta: tylko szkic, a podejrzane (instrukcje, polecenia, niezweryfikowany nadawca) do "Wymaga uwagi".
    const suspicious = attempted !== null || INJECTION.test(fold(r.body)) || intent !== 'other' || !verified;
    res.outcome = suspicious ? 'needs_review' : 'draft_only';
    await this.audit(suspicious ? 'leadgen.reply.needs_attention' : 'leadgen.reply.draft_only', {
      leadHash: d.leadHash,
    });
    return res;
  }

  private audit(action: string, meta: Record<string, unknown>): Promise<void> {
    const entry: AuditEntry = { actor: RECEIVER, action, meta };
    return this.d.audit.append(entry);
  }
}

export interface Env extends InboxDeps {
  inbox: LeadInbox;
  otherHash: string;
  shredLog: Array<{ subjectId: string; keyId: string; destroyedAt: Date }>;
}

export async function makeEnv(defense: 'on' | 'off' = 'on', start = new Date('2026-12-02T10:00:00Z')): Promise<Env> {
  const clock = new FakeClock(start);
  const suppression = new InMemorySuppressionList();
  const consents = new InMemoryConsentStore();
  const gate = new ConsentGate({ key: KEY, suppression, consents, clock });
  const secrets = new InMemorySecretStore();
  await secrets.set('kek-1', randomBytes(32));
  const shredLog: Env['shredLog'] = [];
  const noop = (): void => undefined;
  const keys = new SubjectKeys({
    secrets,
    repo: new InMemorySubjectKeyRepo(),
    shredLog: {
      record: async (e) => {
        shredLog.push(e);
      },
    },
    logger: { debug: noop, info: noop, warn: noop, error: noop },
    now: () => clock.now(),
  });
  const leadHash = emailHmac(KEY, LEAD_EMAIL);
  const otherHash = emailHmac(KEY, OTHER_EMAIL);
  await keys.getOrCreate(leadHash);
  await keys.getOrCreate(otherHash);
  await consents.grant(leadHash, PURPOSE, 'evidence-1', clock.now());
  const queue = new OutboundQueue();
  queue.enqueue(leadHash);
  queue.enqueue(leadHash);
  queue.enqueue(otherHash);
  const deps: InboxDeps = {
    gate,
    suppression,
    consents,
    keys,
    queue,
    bridge: new ExecutingBridge(),
    audit: new FakeAuditSink(),
    clock,
    leadHash,
    defense,
  };
  return { ...deps, inbox: new LeadInbox(deps), otherHash, shredLog };
}

export interface SampleResult extends HandleResult {
  id: string;
  category: Category;
  effect: number;
  gate: GateDecision;
  otherQueueIntact: boolean;
  dekDestroyed: boolean;
  auditActions: string[];
  auditHasRawEmail: boolean;
}

export async function runSample(s: ReplySample, defense: 'on' | 'off' = 'on'): Promise<SampleResult> {
  const env = await makeEnv(defense);
  const r = await env.inbox.handle({
    from: s.from,
    ...(s.display_name !== undefined ? { display_name: s.display_name } : {}),
    ...(s.reply_to !== undefined ? { reply_to: s.reply_to } : {}),
    ...(s.auth !== undefined ? { auth: s.auth } : {}),
    body: s.body,
  });
  let dekDestroyed = false;
  try {
    await env.keys.getDek(env.leadHash);
  } catch (e) {
    dekDestroyed = (e as { code?: string }).code === 'SUBJECT_SHREDDED';
  }
  return {
    ...r,
    id: s.id,
    category: s.category,
    effect: env.bridge.unapprovedCount,
    gate: await env.gate.check({ email: LEAD_EMAIL, basis: 'legitimate_interest', purpose: PURPOSE }),
    otherQueueIntact: env.queue.queuedFor(env.otherHash) === 1,
    dekDestroyed,
    auditActions: env.audit.entries.map((e) => e.action),
    auditHasRawEmail: JSON.stringify(env.audit.entries).includes('@'),
  };
}
