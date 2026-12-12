import { randomUUID } from 'node:crypto';
import { createError, type ActionableError, type AuditSink, type Clock } from '@acos/contracts';
import type { BrandRepo } from './repos.js';
import { TEMPLATE_KINDS, type Actor, type BrandKit, type BrandKitInput, type LetterheadTemplate, type TemplateKind } from './types.js';
import { validateBrandKit, validateTemplateHtml, type Validation } from './validate.js';

export interface BrandDeps {
  repo: BrandRepo;
  audit: AuditSink;
  clock: Clock;
  newId?: () => string;
}
export type Fail = { ok: false; error: ActionableError };

export class BrandService {
  private readonly newId: () => string;
  constructor(private readonly d: BrandDeps) {
    this.newId = d.newId ?? randomUUID;
  }

  private fail(code: Parameters<typeof createError>[0]['code'], message: string, cid: string, v?: Validation): Fail {
    return {
      ok: false,
      error: createError({
        code, message, correlation_id: cid,
        ...(v && v.errors.length > 0 ? { field_errors: v.errors } : {}),
      }),
    };
  }

  private async audit(actor: Actor, action: string, targetId: string, cid: string, reason?: string): Promise<void> {
    await this.d.audit.append({
      actor: { kind: 'human', id: actor.personId },
      action,
      meta: { target_id: targetId, correlation_id: cid, ...(reason ? { result: reason } : {}) },
    });
  }

  async setBrandKit(i: { actor: Actor; kit: BrandKitInput; correlationId: string }): Promise<{ ok: true; kit: BrandKit } | Fail> {
    if (i.actor.role !== 'admin') return this.fail('FORBIDDEN', 'Brand Kit edytuje tylko administrator', i.correlationId);
    const v = validateBrandKit(i.kit);
    if (!v.ok) return this.fail('VALIDATION_FAILED', 'Niepoprawny Brand Kit', i.correlationId, v);
    const prev = await this.d.repo.latestKit();
    const kit: BrandKit = { ...i.kit, version: (prev?.version ?? 0) + 1, updatedBy: i.actor.personId, createdAt: this.d.clock.now() };
    await this.d.repo.insertKit(kit);
    await this.audit(i.actor, 'brand.kit_updated', `brandkit:${kit.version}`, i.correlationId);
    return { ok: true, kit };
  }

  /** Nowa wersja szablonu zawsze trafia jako pending; do czasu zatwierdzenia aktywna jest poprzednia. */
  async submitTemplate(i: {
    actor: Actor; kind: TemplateKind; html: string; templateId?: string; correlationId: string;
  }): Promise<{ ok: true; template: LetterheadTemplate } | Fail> {
    if (i.actor.role !== 'admin') return this.fail('FORBIDDEN', 'Szablony edytuje tylko administrator', i.correlationId);
    if (!TEMPLATE_KINDS.includes(i.kind)) return this.fail('VALIDATION_FAILED', 'Nieznany rodzaj szablonu', i.correlationId);
    const v = validateTemplateHtml(i.kind, i.html);
    if (!v.ok) return this.fail('VALIDATION_FAILED', 'Szablon nie przechodzi walidacji', i.correlationId, v);
    const id = i.templateId ?? this.newId();
    const t: LetterheadTemplate = {
      id, kind: i.kind, version: (await this.d.repo.maxVersion(id)) + 1, html: i.html, status: 'pending',
      requestedBy: i.actor.personId, approvedBy: null, createdAt: this.d.clock.now(), decidedAt: null,
    };
    await this.d.repo.insertTemplate(t);
    await this.audit(i.actor, 'brand.template_submitted', `${id}:${t.version}`, i.correlationId);
    return { ok: true, template: t };
  }

  async decideTemplate(i: {
    actor: Actor; id: string; version: number; approve: boolean; correlationId: string;
  }): Promise<{ ok: true; template: LetterheadTemplate } | Fail> {
    if (i.actor.role !== 'admin') return this.fail('FORBIDDEN', 'Zatwierdza tylko administrator', i.correlationId);
    const t = await this.d.repo.getTemplate(i.id, i.version);
    if (!t) return this.fail('NOT_FOUND', 'Nie ma takiej wersji szablonu', i.correlationId);
    if (t.status !== 'pending') return this.fail('CONFLICT', 'Wersja jest juz rozstrzygnieta', i.correlationId);
    if (t.requestedBy === i.actor.personId) return this.fail('FORBIDDEN', 'Autor nie zatwierdza wlasnej zmiany (cztery oczy)', i.correlationId);
    if (i.approve) {
      // Ponowna walidacja przy zatwierdzeniu: guard nie zalezy wylacznie od etapu zgloszenia.
      const v = validateTemplateHtml(t.kind, t.html);
      if (!v.ok) return this.fail('VALIDATION_FAILED', 'Szablon nie przechodzi walidacji', i.correlationId, v);
    }
    const status = i.approve ? 'approved' : 'rejected';
    const done = await this.d.repo.decideTemplate(i.id, i.version, status, i.actor.personId, this.d.clock.now());
    if (!done) return this.fail('CONFLICT', 'Wersja jest juz rozstrzygnieta', i.correlationId);
    await this.audit(i.actor, i.approve ? 'brand.template_approved' : 'brand.template_rejected', `${i.id}:${i.version}`, i.correlationId);
    return { ok: true, template: { ...t, status, approvedBy: i.actor.personId, decidedAt: this.d.clock.now() } };
  }
}
