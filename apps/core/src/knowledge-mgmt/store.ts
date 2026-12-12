import type { Queryable } from '../safety/counter-store.js';
import { InMemoryFlowStore, PgFlowStore, type FlowStore } from '../w53-common/approval-flow.js';
import { insertRow, selectAll, selectOne, updateRow } from '../w53-common/pg-rows.js';
import type { Article, Question } from './types.js';

export interface KmStore {
  articles: FlowStore<Article>;
  /** Idempotentnie po tresci pytania. */
  insertQuestion(q: Question): Promise<{ question: Question; created: boolean }>;
  getQuestion(id: string): Promise<Question | undefined>;
  /** Atomowo: tylko gdy pytanie jest otwarte. */
  answerQuestion(id: string, articleSlug: string, answeredAt: string): Promise<Question | undefined>;
  listQuestions(status?: Question['status']): Promise<Question[]>;
}

export class InMemoryKmStore implements KmStore {
  readonly articles = new InMemoryFlowStore<Article>((a, b) => a.slug === b.slug);
  readonly questions = new Map<string, Question>();
  async insertQuestion(q: Question): Promise<{ question: Question; created: boolean }> {
    const dup = [...this.questions.values()].find((x) => x.question === q.question);
    if (dup) return { question: dup, created: false };
    this.questions.set(q.id, q);
    return { question: q, created: true };
  }
  async getQuestion(id: string): Promise<Question | undefined> {
    return this.questions.get(id);
  }
  async answerQuestion(id: string, articleSlug: string, answeredAt: string): Promise<Question | undefined> {
    const cur = this.questions.get(id);
    if (!cur || cur.status !== 'open') return undefined;
    const next: Question = { ...cur, status: 'answered', articleSlug, answeredAt };
    this.questions.set(id, next);
    return next;
  }
  async listQuestions(status?: Question['status']): Promise<Question[]> {
    return [...this.questions.values()].filter((q) => !status || q.status === status);
  }
}

export class PgKmStore implements KmStore {
  readonly articles: FlowStore<Article>;
  constructor(private readonly db: Queryable) {
    this.articles = new PgFlowStore<Article>(db, 'km_articles', ['slug']);
  }
  async insertQuestion(q: Question): Promise<{ question: Question; created: boolean }> {
    const row = await insertRow<Question>(this.db, 'km_questions', q);
    if (row) return { question: row, created: true };
    const ex = await selectOne<Question>(this.db, 'SELECT * FROM km_questions WHERE question = $1', [q.question]);
    return { question: ex ?? q, created: false };
  }
  getQuestion(id: string): Promise<Question | undefined> {
    return selectOne<Question>(this.db, 'SELECT * FROM km_questions WHERE id = $1', [id]);
  }
  answerQuestion(id: string, articleSlug: string, answeredAt: string): Promise<Question | undefined> {
    return updateRow<Question>(this.db, 'km_questions', id, { status: 'answered', articleSlug, answeredAt }, { column: 'status', values: ['open'] });
  }
  listQuestions(status?: Question['status']): Promise<Question[]> {
    return status ? selectAll<Question>(this.db, 'SELECT * FROM km_questions WHERE status = $1 ORDER BY created_at', [status]) : selectAll<Question>(this.db, 'SELECT * FROM km_questions ORDER BY created_at');
  }
}
