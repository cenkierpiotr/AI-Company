import { createError, EVT_APPROVAL_DECIDED, type ActionableError, type Clock } from '@acos/contracts';
import { createHash, randomUUID } from 'node:crypto';
import type { InboxRecord, InboxStore } from '../inbox/store.js';
import { ApprovalCodeService } from './codes.js';
import { payloadHash } from './payload-hash.js';

/** Drugi czynnik (WebAuthn): weryfikuje asercje, ktorej challenge to bajty payload_hash. */
export interface SecondFactorVerifier {
  verify(personId: string, payloadHash: string, assertion: unknown): Promise<boolean>;
}

export interface ChatOpsDeps {
  clock: Clock;
  inbox: InboxStore;
  codes: ApprovalCodeService;
  secondFactor: SecondFactorVerifier;
  /** Kwota (grosze) powyzej ktorej wymagany jest drugi czynnik. */
  amountThresholdMinor: number;
  instanceId?: string;
}

export interface ApproveInput {
  approvalId: string;
  approverId: string;
  code: string;
  /** payload_hash, ktory uzytkownik widzial na ekranie. */
  shownPayloadHash: string;
  assertion?: unknown;
}

export type ApproveResult = { ok: true; record: InboxRecord } | { ok: false; error: ActionableError };

const EVT = EVT_APPROVAL_DECIDED;
const urn = (id: string): string => `urn:uuid:${id}`;

export class ChatOpsApproval {
  constructor(private readonly d: ChatOpsDeps) {}

  /** Wydaje kod potwierdzenia zwiazany z aktualnym payload_hash szkicu. */
  async requestCode(approvalId: string): Promise<{ code: string; expiresAt: Date; payloadHash: string }> {
    const draft = await this.d.inbox.draft(approvalId);
    const rec = await this.d.inbox.get(approvalId);
    if (!draft || !rec || rec.status !== 'pending') throw new Error('pozycja nie istnieje albo nie jest oczekujaca');
    const hash = payloadHash(draft);
    return { ...(await this.d.codes.issue(approvalId, hash)), payloadHash: hash };
  }

  requiresSecondFactor(rec: InboxRecord, payload: Record<string, unknown>): boolean {
    if (rec.zone === 'critical') return true;
    const amount = payload['amount_minor'];
    return typeof amount === 'number' && amount > this.d.amountThresholdMinor;
  }

  async approve(i: ApproveInput): Promise<ApproveResult> {
    const cid = randomUUID();
    const fail = (code: Parameters<typeof createError>[0]['code'], message: string): ApproveResult => ({
      ok: false,
      error: createError({ code, message, correlation_id: cid }),
    });
    const rec = await this.d.inbox.get(i.approvalId);
    const draft = await this.d.inbox.draft(i.approvalId);
    if (!rec || !draft) return fail('NOT_FOUND', 'Nie ma takiej pozycji.');
    if (rec.status !== 'pending') return fail('CONFLICT', 'Pozycja jest już rozstrzygnięta.');

    const current = payloadHash(draft);
    if (current !== i.shownPayloadHash) {
      return fail('CONFLICT', 'Treść szkicu różni się od wyświetlonej; odśwież i sprawdź ponownie.');
    }
    const checked = await this.d.codes.check(i.code, i.approvalId, current);
    if (!checked.ok) return fail('FORBIDDEN', `Kod potwierdzenia jest nieprawidłowy lub wygasł (${checked.reason}).`);

    if (this.requiresSecondFactor(rec, draft.payload)) {
      if (i.assertion === undefined) return fail('APPROVAL_REQUIRED', 'Ta pozycja wymaga drugiego czynnika (klucz WebAuthn).');
      if (!(await this.d.secondFactor.verify(i.approverId, current, i.assertion))) {
        return fail('FORBIDDEN', 'Drugi czynnik nie został zweryfikowany.');
      }
    }

    // Spalenie dopiero po przejsciu wszystkich bramek; wyscig dwoch zadan wygra tylko jedno.
    if (!(await this.d.codes.consume(checked.row))) return fail('FORBIDDEN', 'Kod został już użyty.');

    const result = await this.d.inbox.decide(
      {
        approvalId: rec.id,
        decision: 'approve',
        approverId: i.approverId,
        idempotencyKey: `chatops:${checked.row.codeHash.slice(0, 32)}`,
        fingerprint: createHash('sha256').update(`approve:${current}`).digest('hex'),
        piiRef: null,
        expandedSections: 0,
        outcome: rec.controlItem ? 'control_missed' : 'approved',
        subject: EVT,
        envelope: {
          id: urn(randomUUID()),
          instance: this.d.instanceId ?? 'local',
          spec_version: '1',
          schema_version: '1.0.0',
          type: EVT,
          source: 'core.chatops',
          actor: { kind: 'human', id: i.approverId },
          intent_id: urn(rec.intentId),
          causation_depth: 0,
          correlation_id: urn(cid),
          causation_id: urn(rec.intentId),
          idempotency_key: `approval-decided:${rec.id}`,
          ts: this.d.clock.now().toISOString(),
          payload: {
            approval_id: rec.id,
            intent_id: rec.intentId,
            decision: 'approve',
            zone: rec.zone,
            status: 'approved_draft',
            payload_hash: current,
            channel: 'chatops',
          },
          taint: { level: 'trusted', sources: [`human:${i.approverId}`] },
        },
      },
      async () => undefined,
    );
    if (result.kind === 'ok') return { ok: true, record: result.record };
    if (result.kind === 'not_found') return fail('NOT_FOUND', 'Nie ma takiej pozycji.');
    return fail('CONFLICT', 'Pozycja została w międzyczasie rozstrzygnięta.');
  }
}
