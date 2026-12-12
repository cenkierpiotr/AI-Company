import { randomUUID } from 'node:crypto';
import { createError, type ActionableError, type AuditSink } from '@acos/contracts';

// M4-T04: rejestr zrodel leadow. Zrodlo bez podstawy prawnej, pol dozwolonych i retencji nie powstaje.

export type SourceBasis = 'consent' | 'legitimate_interest';
export interface LeadSource {
  code: string;
  legalBasis: SourceBasis;
  allowedFields: string[];
  retentionDays: number;
}

function verr(message: string, code: 'VALIDATION_FAILED' | 'CONFLICT' = 'VALIDATION_FAILED'): ActionableError {
  return createError({ code, message, correlation_id: randomUUID() } as never);
}

export class LeadSourceRegistry {
  private readonly sources = new Map<string, LeadSource>();
  constructor(private readonly audit: AuditSink) {}

  async register(input: LeadSource): Promise<LeadSource> {
    if (!/^[a-z0-9][a-z0-9_-]{1,31}$/.test(input.code)) throw verr('nieprawidlowy kod zrodla');
    if (input.legalBasis !== 'consent' && input.legalBasis !== 'legitimate_interest') {
      throw verr('zrodlo wymaga podstawy prawnej');
    }
    if (!Array.isArray(input.allowedFields) || input.allowedFields.length === 0) {
      throw verr('zrodlo wymaga listy pol dozwolonych');
    }
    if (!Number.isInteger(input.retentionDays) || input.retentionDays < 1 || input.retentionDays > 730) {
      throw verr('retencja musi byc w zakresie 1-730 dni');
    }
    if (this.sources.has(input.code)) throw verr('zrodlo juz istnieje', 'CONFLICT');
    const s: LeadSource = { ...input, allowedFields: [...input.allowedFields] };
    await this.audit.append({
      actor: { kind: 'system', id: 'leadgen' },
      action: 'leadgen.source.registered',
      meta: { code: s.code, legal_basis: s.legalBasis, retention_days: s.retentionDays },
    } as never);
    this.sources.set(s.code, s);
    return s;
  }

  get(code: string): LeadSource | undefined {
    return this.sources.get(code);
  }

  filterFields(code: string, fields: Record<string, unknown>): Record<string, unknown> {
    const s = this.sources.get(code);
    if (!s) throw verr('nieznane zrodlo');
    for (const k of Object.keys(fields)) {
      if (!s.allowedFields.includes(k)) throw verr(`pole spoza allowed_fields: ${k}`);
    }
    return { ...fields };
  }
}
