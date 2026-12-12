import { randomUUID } from 'node:crypto';
import type { AuditClient, AuditPool } from '../../src/audit/pool.js';

// Pamieciowa atrapa puli Postgresa dla PgInboxStore: trzyma tylko te tabele, ktorych dotyka store
// (intents, approvals, inbox_drafts, decision_metrics, outbox) i udaje funkcje transakcyjne
// (BEGIN/COMMIT/ROLLBACK, FOR UPDATE, acos_idempotency_claim). Dzieki temu logike SQL store'u
// sprawdzamy bez Dockera; zgodnosc z prawdziwym Postgresem pilnuje test *.int.test.ts.

export interface FakeIntentRow {
  id: string;
  type: string;
  envelope: Record<string, unknown>;
  status: 'proposed' | 'drafted' | 'rejected';
  requires_content_preview: boolean;
  decided_by: string | null;
  decided_at: Date | null;
}

export interface FakeApprovalRow {
  id: string;
  intent_id: string;
  zone: string;
  preview: Record<string, unknown>;
  status: 'pending' | 'approved_draft' | 'rejected';
  approver_id: string | null;
  decision_pii_ref: string | null;
  created_at: Date;
  decided_at: Date | null;
  shown_at: Date | null;
  audit_sample: boolean;
  control_item: boolean;
}

export interface FakeDraftRow {
  approval_id: string;
  intent_type: string;
  taint: string;
  payload: Record<string, unknown>;
}

export interface FakeMetricRow {
  approval_id: string;
  zone: string;
  shown_at: Date | null;
  decided_at: Date;
  expanded_sections: number;
  outcome: string;
  control_item: boolean;
  audit_sample: boolean;
}

const ZONE_RANK: Record<string, number> = { critical: 0, attention: 1, routine: 2 };

// Store przekazuje JSON pod $N::jsonb; atrapa musi go znormalizowac do obiektu jak sterownik pg.
function asObject(v: unknown): Record<string, unknown> {
  if (typeof v === 'string') return JSON.parse(v) as Record<string, unknown>;
  return v !== null && typeof v === 'object' ? (v as Record<string, unknown>) : {};
}

const previewOf = (a: FakeApprovalRow): Record<string, unknown> => asObject(a.preview);

export class FakeInboxPool implements AuditPool {
  readonly intents = new Map<string, FakeIntentRow>();
  readonly approvals = new Map<string, FakeApprovalRow>();
  readonly drafts = new Map<string, FakeDraftRow>();
  readonly metrics: FakeMetricRow[] = [];
  readonly outbox: Array<{ subject: string; envelope: Record<string, unknown> }> = [];
  readonly claims = new Map<string, string>();

  constructor(private readonly now: () => Date = () => new Date(0)) {}

  // W prawdziwej bazie intencje zaklada policy-engine (InboxSink enqueue tylko dokłada pozycje),
  // wiec testy musza je najpierw zasiac - tak jak robi to policy-engine przed enqueue.
  seedIntent(intentId: string, type: string, requiresContentPreview = false): void {
    this.intents.set(intentId, {
      id: intentId,
      type,
      envelope: {},
      status: 'drafted',
      requires_content_preview: requiresContentPreview,
      decided_by: 'policy-engine',
      decided_at: this.now(),
    });
  }

  // Wiersz widoku inbox_items: approvals + intents + inbox_drafts.
  viewRows(): Array<Record<string, unknown>> {
    return [...this.approvals.values()].map((a) => {
      const intent = this.intents.get(a.intent_id);
      const draft = this.drafts.get(a.id);
      return {
        id: a.id,
        intent_id: a.intent_id,
        agent_id: previewOf(a)['agent_id'] ?? null,
        intent_type: draft?.intent_type ?? intent?.type ?? null,
        zone: a.zone,
        status: a.status,
        requires_content_preview: intent?.requires_content_preview ?? false,
        approver_id: a.approver_id,
        created_at: a.created_at,
        decided_at: a.decided_at,
        shown_at: a.shown_at,
        audit_sample: a.audit_sample,
        control_item: a.control_item,
      };
    });
  }

  async query(text: string, params: unknown[] = []): Promise<{ rows: unknown[] }> {
    if (text.includes('INSERT INTO intents')) {
      const [id, type, envelope, requiresPreview] = params as [string, string, Record<string, unknown>, boolean];
      if (!this.intents.has(id)) {
        this.intents.set(id, {
          id,
          type,
          envelope,
          status: 'drafted',
          requires_content_preview: requiresPreview,
          decided_by: 'policy-engine',
          decided_at: this.now(),
        });
      }
      return { rows: [] };
    }
    if (text.includes('INSERT INTO approvals')) {
      const [intentId, zone, preview, auditSample, control] = params as [
        string,
        string,
        Record<string, unknown>,
        boolean,
        boolean,
      ];
      if (![...this.approvals.values()].some((a) => a.intent_id === intentId)) {
        if (!this.intents.has(intentId)) throw new Error('FakeInboxPool: brak intencji (FK approvals.intent_id)');
        const id = randomUUID();
        this.approvals.set(id, {
          id,
          intent_id: intentId,
          zone,
          preview: asObject(preview),
          status: 'pending',
          approver_id: null,
          decision_pii_ref: null,
          created_at: this.now(),
          decided_at: null,
          shown_at: null,
          audit_sample: auditSample,
          control_item: control,
        });
      }
      return { rows: [] };
    }
    if (text.includes('INSERT INTO inbox_drafts')) {
      const [intentId, intentType, taint, payload] = params as [string, string, string, Record<string, unknown>];
      const approval = [...this.approvals.values()].find((a) => a.intent_id === intentId);
      if (!approval) throw new Error('FakeInboxPool: brak zatwierdzenia dla szkicu (INSERT ... SELECT bez wiersza)');
      if (!this.drafts.has(approval.id)) {
        this.drafts.set(approval.id, { approval_id: approval.id, intent_type: intentType, taint, payload: asObject(payload) });
      }
      return { rows: [] };
    }
    if (text.includes('COALESCE(d.intent_type')) {
      const approval = this.approvals.get(String(params[0]));
      if (!approval) return { rows: [] };
      const intent = this.intents.get(approval.intent_id);
      const draft = this.drafts.get(approval.id);
      const envelopeTaint = (intent?.envelope['taint'] as { level?: string } | undefined)?.level;
      return {
        rows: [
          {
            intent_type: draft?.intent_type ?? intent?.type ?? null,
            payload: draft?.payload ?? (intent?.envelope['payload'] as Record<string, unknown> | undefined) ?? null,
            taint: draft?.taint ?? envelopeTaint ?? null,
          },
        ],
      };
    }
    if (text.includes('UPDATE approvals SET shown_at')) {
      const a = this.approvals.get(String(params[0]));
      if (a && a.shown_at === null) a.shown_at = this.now();
      return { rows: [] };
    }
    if (text.includes('SELECT decided_at FROM approvals')) {
      const [approverId, since] = params as [string, Date];
      return {
        rows: [...this.approvals.values()]
          .filter(
            (a) =>
              a.approver_id === approverId &&
              a.status === 'approved_draft' &&
              a.decided_at !== null &&
              a.decided_at.getTime() >= since.getTime(),
          )
          .map((a) => ({ decided_at: a.decided_at })),
      };
    }
    if (text.includes('FROM decision_metrics')) {
      return { rows: this.metrics.map((m) => ({ ...m })) };
    }
    if (text.includes('FROM inbox_items')) {
      const where: Array<(r: Record<string, unknown>) => boolean> = [];
      const filterParams = text.includes('LIMIT') ? params.slice(0, -1) : params;
      let i = 0;
      if (text.includes('status = $')) {
        const want = filterParams[i++];
        where.push((r) => r['status'] === want);
      }
      if (text.includes('zone = $')) {
        const want = filterParams[i++];
        where.push((r) => r['zone'] === want);
      }
      const rows = this.viewRows().filter((r) => where.every((f) => f(r)));
      if (!text.includes('LIMIT')) {
        // get(): filtr po id przekazany w WHERE id = $1
        return { rows: rows.filter((r) => r['id'] === params[0]) };
      }
      const limit = Number(params[params.length - 1]);
      const sorted = rows.sort(
        (a, b) =>
          (ZONE_RANK[String(a['zone'])] ?? 9) - (ZONE_RANK[String(b['zone'])] ?? 9) ||
          (a['created_at'] as Date).getTime() - (b['created_at'] as Date).getTime() ||
          String(a['id']).localeCompare(String(b['id'])),
      );
      return { rows: sorted.slice(0, limit) };
    }
    throw new Error(`FakeInboxPool: nieznane zapytanie ${text}`);
  }

  private snapshot() {
    return {
      intents: structuredClone([...this.intents]),
      approvals: structuredClone([...this.approvals]),
      drafts: structuredClone([...this.drafts]),
      metrics: structuredClone(this.metrics),
      outbox: structuredClone(this.outbox),
      claims: [...this.claims],
    };
  }

  private restore(s: ReturnType<FakeInboxPool['snapshot']>): void {
    this.intents.clear();
    s.intents.forEach(([k, v]) => this.intents.set(k, v));
    this.approvals.clear();
    s.approvals.forEach(([k, v]) => this.approvals.set(k, v));
    this.drafts.clear();
    s.drafts.forEach(([k, v]) => this.drafts.set(k, v));
    this.metrics.splice(0, this.metrics.length, ...s.metrics);
    this.outbox.splice(0, this.outbox.length, ...s.outbox);
    this.claims.clear();
    s.claims.forEach(([k, v]) => this.claims.set(k, v));
  }

  async connect(): Promise<AuditClient> {
    let snap: ReturnType<FakeInboxPool['snapshot']> | null = null;
    return {
      query: async (text: string, params: unknown[] = []) => {
        if (text.startsWith('BEGIN')) {
          snap = this.snapshot();
          return { rows: [] };
        }
        if (text.startsWith('ROLLBACK')) {
          if (snap) this.restore(snap);
          snap = null;
          return { rows: [] };
        }
        if (text.startsWith('COMMIT')) {
          snap = null;
          return { rows: [] };
        }
        if (text.includes('FOR UPDATE')) {
          const a = this.approvals.get(String(params[0]));
          return { rows: a ? [{ id: a.id }] : [] };
        }
        if (text.includes('acos_idempotency_claim')) {
          const [scope, key, fingerprint] = params as [string, string, string];
          const k = `${scope}|${key}`;
          const existing = this.claims.get(k);
          if (existing === undefined) {
            this.claims.set(k, fingerprint);
            return { rows: [{ result_ref: fingerprint, created: true }] };
          }
          return { rows: [{ result_ref: existing, created: false }] };
        }
        if (text.includes('UPDATE approvals SET status')) {
          const [id, status, approverId, piiRef] = params as [string, 'approved_draft' | 'rejected', string, string | null];
          const a = this.approvals.get(id);
          if (!a || a.status !== 'pending') return { rows: [] };
          a.status = status;
          a.approver_id = approverId;
          a.decision_pii_ref = piiRef;
          a.decided_at = this.now();
          return { rows: [{ id }] };
        }
        if (text.includes('INSERT INTO outbox')) {
          const [subject, envelope] = params as [string, Record<string, unknown>];
          this.outbox.push({ subject, envelope });
          return { rows: [] };
        }
        if (text.includes('INSERT INTO decision_metrics')) {
          const [approvalId, zone, shownAt, decidedAt, expandedSections, outcome, controlItem, auditSample] = params as [
            string, string, Date | null, Date, number, string, boolean, boolean,
          ];
          this.metrics.push({
            approval_id: approvalId,
            zone,
            shown_at: shownAt,
            decided_at: decidedAt,
            expanded_sections: Number(expandedSections),
            outcome,
            control_item: controlItem,
            audit_sample: auditSample,
          });
          return { rows: [] };
        }
        // Odczyt wiersza po aktualizacji statusu (ten sam SQL co get()).
        return this.query(text, params);
      },
      release: () => undefined,
    };
  }
}
