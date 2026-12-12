import { randomUUID } from 'node:crypto';
import type { AuditSink, Clock } from '@acos/contracts';
import type { InboxSink } from '../policy/engine.js';
import { ApprovalFlow } from '../w53-common/approval-flow.js';
import { DomainError, isValidDate, textIn, type Actor } from '../w53-common/errors.js';
import type { KmStore } from './store.js';
import { KM_AGENT_ID, KM_PUBLISH_INTENT, SLUG_RE, type Article, type Question } from './types.js';

export interface KmServiceDeps {
  clock: Clock;
  store: KmStore;
  inbox: InboxSink;
  audit: AuditSink;
  newId?: () => string;
}

/**
 * Zarzadzanie wiedza: szkice artykulow (publikacja przez czlowieka innego niz autor), pytania do bazy wiedzy
 * oraz wskazywanie przeterminowanych artykulow. Sam modul niczego nie publikuje.
 */
export class KmService {
  private readonly flow: ApprovalFlow<Article>;
  private readonly id: () => string;
  constructor(private readonly d: KmServiceDeps) {
    this.id = d.newId ?? randomUUID;
    this.flow = new ApprovalFlow<Article>({
      clock: d.clock,
      store: d.store.articles,
      inbox: d.inbox,
      audit: d.audit,
      intentType: KM_PUBLISH_INTENT,
      auditPrefix: 'km.article',
      moduleAgentId: KM_AGENT_ID,
      noun: 'Artykul',
      preview: (a) => ({ slug: a.slug, title: a.title, body: a.body, review_due: a.reviewDue }),
      newId: this.id,
    });
  }

  async draftArticle(input: { slug: string; title: string; body: string; ownerRef: string; reviewDue: string }, actor: Actor): Promise<{ article: Article; created: boolean }> {
    if (!SLUG_RE.test(input.slug)) throw new DomainError('INVALID', 'Slug: male litery, cyfry, myslniki (do 80 znakow).');
    if (!isValidDate(input.reviewDue)) throw new DomainError('INVALID', 'Termin przegladu: poprawna data RRRR-MM-DD.');
    if (input.reviewDue < this.d.clock.now().toISOString().slice(0, 10)) throw new DomainError('INVALID', 'Termin przegladu nie moze byc w przeszlosci.');
    if (!input.ownerRef) throw new DomainError('INVALID', 'Brak wlasciciela artykulu.');
    const res = await this.flow.create(
      { id: this.id(), slug: input.slug, title: textIn(input.title, 1, 200, 'Tytul'), body: textIn(input.body, 1, 20000, 'Tresc'), ownerRef: input.ownerRef, reviewDue: input.reviewDue, status: 'draft', draftedBy: actor.id, decidedBy: null, createdAt: this.flow.nowIso(), decidedAt: null, doneAt: null },
      actor,
    );
    return { article: res.item, created: res.created };
  }
  submitForApproval(id: string, actor: Actor): Promise<{ intentId: string }> {
    return this.flow.submit(id, actor);
  }
  decide(id: string, approve: boolean, actor: Actor): Promise<Article> {
    return this.flow.decide(id, approve, actor);
  }
  markPublished(id: string, actor: Actor): Promise<Article> {
    return this.flow.markDone(id, actor);
  }
  listArticles(status?: Article['status']): Promise<Article[]> {
    return this.flow.list(status);
  }

  /** Opublikowane artykuly z minionym terminem przegladu (do odswiezenia); tylko odczyt. */
  async stale(): Promise<Article[]> {
    const today = this.d.clock.now().toISOString().slice(0, 10);
    return (await this.flow.list('done')).filter((a) => a.reviewDue < today);
  }

  /** Pytanie do bazy wiedzy; to samo pytanie drugi raz zwraca istniejace. */
  async askQuestion(text: string, actor: Actor): Promise<{ question: Question; created: boolean }> {
    const res = await this.d.store.insertQuestion({ id: this.id(), question: textIn(text, 1, 500, 'Pytanie'), status: 'open', articleSlug: null, createdAt: this.flow.nowIso(), answeredAt: null });
    if (res.created) await this.flow.audit(actor, 'question.asked', { question_id: res.question.id });
    return res;
  }

  /** Odpowiedz = wskazanie OPUBLIKOWANEGO artykulu (szkic nie jest wiedza). */
  async answerQuestion(questionId: string, slug: string, actor: Actor): Promise<Question> {
    const q = await this.d.store.getQuestion(questionId);
    if (!q) throw new DomainError('NOT_FOUND', 'Nie znaleziono pytania.');
    const published = (await this.flow.list('done')).find((a) => a.slug === slug);
    if (!published) throw new DomainError('INVALID', 'Artykul nie istnieje lub nie jest opublikowany.');
    const next = await this.d.store.answerQuestion(q.id, slug, this.flow.nowIso());
    if (!next) throw new DomainError('CONFLICT', 'Pytanie jest juz zamkniete.');
    await this.flow.audit(actor, 'question.answered', { question_id: q.id, slug });
    return next;
  }
  listQuestions(status?: Question['status']): Promise<Question[]> {
    return this.d.store.listQuestions(status);
  }
}
