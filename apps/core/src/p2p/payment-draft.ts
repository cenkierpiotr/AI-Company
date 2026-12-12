import { createHash } from 'node:crypto';
import type { AuditSink } from '@acos/contracts';
import type { Queryable } from '../safety/counter-store.js';
import type { CheckResult } from './counterparty-store.js';
import type { MatchResult } from './match3way.js';

/**
 * M3-T08: szkic platnosci. Wylacznie tryb draft: modul nie ma sciezki wykonania przelewu.
 * Port banku jest definiowany tutaj (konektor `bank-draft` implementuje go strukturalnie),
 * wiec core nie zalezy od pakietu konektora.
 */
export interface BankDraftRequest {
  invoiceId: string;
  amountMinor: bigint;
  iban: string;
  vat?: { amountMinor: bigint; iban: string };
  idempotencyKey: string;
}

export interface BankDraftReceipt {
  externalRef: string;
  reused: boolean;
}

export interface BankDraftGateway {
  readonly mode: string;
  createDraft(req: BankDraftRequest): Promise<BankDraftReceipt>;
  cancelDraft(externalRef: string): Promise<void>;
}

export type PaymentDraftBlock =
  | 'connector_not_draft'
  | 'vendor_not_ok'
  | 'match_not_ok'
  | 'open_incident'
  | 'amount_invalid'
  | 'mpp_vat_missing'
  | 'draft_exists'
  | 'idempotency_conflict'
  | 'not_found'
  | 'already_cancelled'
  | 'reason_invalid';

export class PaymentDraftError extends Error {
  constructor(
    readonly code: PaymentDraftBlock,
    message?: string,
  ) {
    super(message ?? code);
    this.name = 'PaymentDraftError';
  }
}

export type PaymentDraftStatus = 'draft' | 'cancelled';

export interface PaymentDraftRecord {
  id: string;
  invoiceId: string;
  variant: 'standard' | 'mpp';
  grossMinor: bigint;
  amountMinor: bigint;
  vatMinor: bigint | null;
  ibanHash: string;
  vatIbanHash: string | null;
  status: PaymentDraftStatus;
  idempotencyKey: string;
  externalRef: string;
  createdBy: string;
  compensatedBy: string | null;
  cancelReasonCode: string | null;
}

export interface PaymentDraftStore {
  findActiveByInvoice(invoiceId: string): Promise<PaymentDraftRecord | null>;
  get(id: string): Promise<PaymentDraftRecord | null>;
  insert(rec: Omit<PaymentDraftRecord, 'id'>): Promise<PaymentDraftRecord>;
  markCancelled(id: string, compensatedBy: string, reasonCode: string): Promise<void>;
}

export class InMemoryPaymentDraftStore implements PaymentDraftStore {
  readonly records = new Map<string, PaymentDraftRecord>();
  private seq = 0;
  async findActiveByInvoice(invoiceId: string): Promise<PaymentDraftRecord | null> {
    for (const r of this.records.values()) if (r.invoiceId === invoiceId && r.status !== 'cancelled') return r;
    return null;
  }
  async get(id: string): Promise<PaymentDraftRecord | null> {
    return this.records.get(id) ?? null;
  }
  async insert(rec: Omit<PaymentDraftRecord, 'id'>): Promise<PaymentDraftRecord> {
    const id = `pd-${++this.seq}`;
    const row = { ...rec, id };
    this.records.set(id, row);
    return row;
  }
  async markCancelled(id: string, compensatedBy: string, reasonCode: string): Promise<void> {
    const r = this.records.get(id);
    if (r) {
      r.status = 'cancelled';
      r.compensatedBy = compensatedBy;
      r.cancelReasonCode = reasonCode;
    }
  }
}

/** Implementacja Pg (kolumny jak w migracji 0071); testowana na atrapie, int na serwerze testowym. */
export class PgPaymentDraftStore implements PaymentDraftStore {
  constructor(private readonly db: Queryable) {}

  private map(row: Record<string, unknown>): PaymentDraftRecord {
    const big = (v: unknown): bigint | null => (v === null || v === undefined ? null : BigInt(String(v)));
    return {
      id: String(row['id']),
      invoiceId: String(row['invoice_id']),
      variant: row['variant'] as 'standard' | 'mpp',
      grossMinor: BigInt(String(row['gross_minor'])),
      amountMinor: BigInt(String(row['amount_minor'])),
      vatMinor: big(row['vat_minor']),
      ibanHash: String(row['iban_hash']),
      vatIbanHash: row['vat_iban_hash'] === null ? null : String(row['vat_iban_hash']),
      status: row['status'] as PaymentDraftStatus,
      idempotencyKey: String(row['idempotency_key']),
      externalRef: String(row['external_ref']),
      createdBy: String(row['created_by']),
      compensatedBy: row['compensated_by'] === null ? null : String(row['compensated_by']),
      cancelReasonCode: row['cancel_reason_code'] === null ? null : String(row['cancel_reason_code']),
    };
  }

  async findActiveByInvoice(invoiceId: string): Promise<PaymentDraftRecord | null> {
    const r = await this.db.query("SELECT * FROM payment_drafts WHERE invoice_id = $1 AND status <> 'cancelled'", [invoiceId]);
    const row = r.rows[0] as Record<string, unknown> | undefined;
    return row ? this.map(row) : null;
  }

  async get(id: string): Promise<PaymentDraftRecord | null> {
    const r = await this.db.query('SELECT * FROM payment_drafts WHERE id = $1', [id]);
    const row = r.rows[0] as Record<string, unknown> | undefined;
    return row ? this.map(row) : null;
  }

  async insert(rec: Omit<PaymentDraftRecord, 'id'>): Promise<PaymentDraftRecord> {
    const r = await this.db.query(
      `INSERT INTO payment_drafts (invoice_id, variant, gross_minor, amount_minor, vat_minor, iban_hash, vat_iban_hash,
         status, idempotency_key, external_ref, created_by)
       VALUES ($1, $2, $3, $4, $5, $6, $7, 'draft', $8, $9, $10) RETURNING id`,
      [
        rec.invoiceId,
        rec.variant,
        rec.grossMinor.toString(),
        rec.amountMinor.toString(),
        rec.vatMinor === null ? null : rec.vatMinor.toString(),
        rec.ibanHash,
        rec.vatIbanHash,
        rec.idempotencyKey,
        rec.externalRef,
        rec.createdBy,
      ],
    );
    return { ...rec, id: String((r.rows[0] as Record<string, unknown>)['id']) };
  }

  async markCancelled(id: string, compensatedBy: string, reasonCode: string): Promise<void> {
    await this.db.query(
      `UPDATE payment_drafts SET status = 'cancelled', compensated_by = $2, cancelled_at = now(), cancel_reason_code = $3
       WHERE id = $1 AND status <> 'cancelled'`,
      [id, compensatedBy, reasonCode],
    );
  }
}

export interface PaymentDraftDeps {
  store: PaymentDraftStore;
  bank: BankDraftGateway;
  audit: AuditSink;
  /** Czy faktura ma otwarty incydent (tabela incidents, status open). */
  hasOpenIncident(invoiceId: string): Promise<boolean>;
}

export interface CreatePaymentDraftInput {
  invoiceId: string;
  grossMinor: bigint;
  iban: string;
  /** Wynik sprawdzenia kontrahenta (T03): status ok oznacza zgodnosc z biala lista. */
  vendor: CheckResult;
  /** Wynik trojstronnego dopasowania (T05). exceptionApprovalId = zatwierdzony wyjatek. */
  match: { result: MatchResult; exceptionApprovalId?: string };
  /** Wariant MPP: kwota VAT i rachunek VAT kontrahenta (wymagane, gdy vendor.mpp). */
  vat?: { amountMinor: bigint; iban: string };
  actorId: string;
}

export interface CreatePaymentDraftResult {
  draft: PaymentDraftRecord;
  /** true, gdy ten sam szkic zwrocono idempotentnie (bez ponownego zapisu). */
  reused: boolean;
}

const REASON = /^[a-z0-9_]{1,64}$/;

export function hashIban(iban: string): string {
  return createHash('sha256').update(iban.replace(/\s/g, '')).digest('hex');
}

/** sha256(invoice_id|amount|iban); kwota to kwota brutto szkicu w groszach. */
export function draftIdempotencyKey(invoiceId: string, grossMinor: bigint, iban: string): string {
  return createHash('sha256').update(`${invoiceId}|${grossMinor.toString()}|${iban.replace(/\s/g, '')}`).digest('hex');
}

export class PaymentDraftService {
  constructor(private readonly d: PaymentDraftDeps) {}

  private async block(code: PaymentDraftBlock, invoiceId: string, actorId: string): Promise<never> {
    await this.d.audit.append({
      actor: { kind: 'human', id: actorId },
      action: 'p2p.payment_draft.blocked',
      meta: { subject_id: invoiceId, reason_code: code },
    });
    throw new PaymentDraftError(code);
  }

  async createDraft(i: CreatePaymentDraftInput): Promise<CreatePaymentDraftResult> {
    if (this.d.bank.mode !== 'draft') return this.block('connector_not_draft', i.invoiceId, i.actorId);
    if (i.vendor.status !== 'ok') return this.block('vendor_not_ok', i.invoiceId, i.actorId);
    if (i.match.result !== 'ok' && i.match.exceptionApprovalId === undefined) {
      return this.block('match_not_ok', i.invoiceId, i.actorId);
    }
    if (await this.d.hasOpenIncident(i.invoiceId)) return this.block('open_incident', i.invoiceId, i.actorId);
    if (i.grossMinor <= 0n) return this.block('amount_invalid', i.invoiceId, i.actorId);

    const mpp = i.vendor.mpp;
    let amountMinor = i.grossMinor;
    let vat: { amountMinor: bigint; iban: string } | undefined;
    if (mpp) {
      if (i.vat === undefined || i.vat.amountMinor <= 0n || i.vat.amountMinor >= i.grossMinor) {
        return this.block('mpp_vat_missing', i.invoiceId, i.actorId);
      }
      vat = i.vat;
      amountMinor = i.grossMinor - i.vat.amountMinor;
    }

    const key = draftIdempotencyKey(i.invoiceId, i.grossMinor, i.iban);
    const active = await this.d.store.findActiveByInvoice(i.invoiceId);
    if (active) {
      if (active.idempotencyKey === key) return { draft: active, reused: true };
      return this.block('draft_exists', i.invoiceId, i.actorId);
    }

    const receipt = await this.d.bank.createDraft({
      invoiceId: i.invoiceId,
      amountMinor,
      iban: i.iban,
      ...(vat ? { vat } : {}),
      idempotencyKey: key,
    });
    const draft = await this.d.store.insert({
      invoiceId: i.invoiceId,
      variant: mpp ? 'mpp' : 'standard',
      grossMinor: i.grossMinor,
      amountMinor,
      vatMinor: vat ? vat.amountMinor : null,
      ibanHash: hashIban(i.iban),
      vatIbanHash: vat ? hashIban(vat.iban) : null,
      status: 'draft',
      idempotencyKey: key,
      externalRef: receipt.externalRef,
      createdBy: i.actorId,
      compensatedBy: null,
      cancelReasonCode: null,
    });
    await this.d.audit.append({
      actor: { kind: 'human', id: i.actorId },
      action: 'p2p.payment_draft.created',
      meta: { subject_id: i.invoiceId, target_id: draft.id, kind: draft.variant, result: 'draft' },
    });
    return { draft, reused: false };
  }

  /** Kompensacja: jedyne cofniecie szkicu (cancel_payment_draft). Zwalnia blokade faktury. */
  async cancelDraft(draftId: string, actorId: string, reasonCode: string): Promise<void> {
    if (!REASON.test(reasonCode)) throw new PaymentDraftError('reason_invalid');
    const rec = await this.d.store.get(draftId);
    if (!rec) throw new PaymentDraftError('not_found');
    if (rec.status === 'cancelled') throw new PaymentDraftError('already_cancelled');
    await this.d.bank.cancelDraft(rec.externalRef);
    await this.d.store.markCancelled(draftId, actorId, reasonCode);
    await this.d.audit.append({
      actor: { kind: 'human', id: actorId },
      action: 'p2p.payment_draft.cancelled',
      meta: { subject_id: rec.invoiceId, target_id: rec.id, reason_code: reasonCode, result: 'cancelled' },
    });
  }
}
