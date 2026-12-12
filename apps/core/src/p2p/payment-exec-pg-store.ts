// Audyt 2026-12-07 (luka 7): magazyn Postgres dla handlera `cmd.payment.execute` (tabele z migracji 0071 i 0141).
// Tylko odczyt szkicow/zatwierdzen/limitow i zapis rejestru wykonan; nie wola banku.
import type { Queryable } from '../safety/counter-store.js';
import type { Approval } from '../policy/four-eyes.js';
import type { PaymentDraftView, PaymentExecStore, PaymentLimits } from './payment-exec.js';

/** Tabela payment_approvals nie ma kolumny roli: zapis do niej robi wylacznie czlowiek-zatwierdzajacy, wiec rola jest stala. */
export const PG_APPROVER_ROLE = 'approver';

const WARSAW_DAY = "(created_at AT TIME ZONE 'Europe/Warsaw')::date = ($1::timestamptz AT TIME ZONE 'Europe/Warsaw')::date";

export class PgPaymentExecStore implements PaymentExecStore {
  constructor(private readonly db: Queryable) {}

  async getDraft(id: string): Promise<PaymentDraftView | null> {
    const r = (await this.db.query(
      'SELECT d.id, d.created_by, d.amount_minor, d.iban_hash, d.status, i.gross_minor FROM payment_drafts d JOIN invoices i ON i.id = d.invoice_id WHERE d.id = $1',
      [id],
    )).rows[0];
    if (!r) return null;
    return {
      id: String(r['id']),
      authorPersonId: String(r['created_by']),
      amountMinor: BigInt(String(r['amount_minor'])),
      ibanHash: String(r['iban_hash']),
      status: String(r['status']) === 'cancelled' ? 'cancelled' : 'draft',
      // Kwota referencyjna: brutto faktury (PO/WZ dojda razem z trojstronnym dopasowaniem); pusta lista = zatrzymanie platnosci.
      referenceAmountsMinor: r['gross_minor'] === null || r['gross_minor'] === undefined ? [] : [BigInt(String(r['gross_minor']))],
      // Faktura nie przechowuje hasha rachunku; porownanie z biala lista robi bank-draft przy tworzeniu szkicu.
      invoiceIbanHash: null,
    };
  }

  async approvals(draftId: string): Promise<Approval[]> {
    const r = await this.db.query('SELECT approver_person_id FROM payment_approvals WHERE draft_id = $1 ORDER BY approved_at', [draftId]);
    return r.rows.map((x) => ({ personId: String(x['approver_person_id']), role: PG_APPROVER_ROLE }));
  }

  async limits(scope: string): Promise<PaymentLimits | null> {
    const r = (await this.db.query('SELECT daily_limit, per_tx_limit FROM payment_limits WHERE scope = $1', [scope])).rows[0];
    return r ? { dailyLimitMinor: BigInt(String(r['daily_limit'])), perTxLimitMinor: BigInt(String(r['per_tx_limit'])) } : null;
  }

  async isKnownBeneficiary(ibanHash: string): Promise<boolean> {
    return (await this.db.query('SELECT 1 FROM known_beneficiaries WHERE iban_hash = $1', [ibanHash])).rows.length > 0;
  }

  async spentToday(_scope: string, now: Date): Promise<bigint> {
    const r = (await this.db.query(`SELECT COALESCE(sum(amount_minor), 0)::text AS s FROM payment_executions WHERE status IN ('pending', 'executed') AND ${WARSAW_DAY}`, [now.toISOString()])).rows[0];
    return BigInt(String(r?.['s'] ?? '0'));
  }

  async spentTodayToBeneficiary(ibanHash: string, now: Date): Promise<bigint> {
    const r = (await this.db.query(
      `SELECT COALESCE(sum(e.amount_minor), 0)::text AS s FROM payment_executions e JOIN payment_drafts d ON d.id = e.draft_id WHERE e.status IN ('pending', 'executed') AND d.iban_hash = $2 AND (e.created_at AT TIME ZONE 'Europe/Warsaw')::date = ($1::timestamptz AT TIME ZONE 'Europe/Warsaw')::date`,
      [now.toISOString(), ibanHash],
    )).rows[0];
    return BigInt(String(r?.['s'] ?? '0'));
  }

  async findExecutionByKey(key: string): Promise<{ externalRef: string; status: string } | null> {
    const r = (await this.db.query("SELECT external_ref, status FROM payment_executions WHERE idempotency_key = $1 AND status <> 'held' LIMIT 1", [key])).rows[0];
    return r ? { externalRef: String(r['external_ref'] ?? ''), status: String(r['status']) } : null;
  }

  async recordExecution(r: Parameters<PaymentExecStore['recordExecution']>[0]): Promise<void> {
    const iso = r.now.toISOString();
    await this.db.query(
      'INSERT INTO payment_executions (draft_id, amount_minor, status, idempotency_key, external_ref, held_reason, created_at, updated_at) VALUES ($1, $2, $3, $4, $5, $6, $7, $7) ON CONFLICT DO NOTHING',
      [r.draftId, r.amountMinor.toString(), r.status, r.idempotencyKey, r.externalRef, r.heldReason, iso],
    );
  }
}
