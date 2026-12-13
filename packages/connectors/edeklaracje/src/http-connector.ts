// K6: klient bramki e-Deklaracji MF. Zbudowany wg dokumentacji (WE-WY v2.4), niezweryfikowany na zywo.
// Zasady: (1) wysylka tylko w trybie execute z decisionRef i approvedBy; (2) wysylka NIE jest powtarzana
// automatycznie (powtorzony sendDocument moglby zlozyc deklaracje dwa razy); niepewny wynik = OUTCOME_UNKNOWN,
// czlowiek sprawdza w e-Deklaracjach; (3) tylko requestUPO (odczyt) ma retry; (4) certyfikat/klucz zostaja
// w `DocumentSigner` (SecretStore), nigdy w kodzie.
import { createHash } from 'node:crypto';
import { z } from 'zod';
import {
  ConnectorApiError,
  assertMode,
  mapHttpError,
  withRetry,
  type Connector,
  type HttpTransport,
  type ModeGates,
} from '@acos/connector-sdk';
import {
  EdeklaracjaError,
  PERIOD_RE,
  type EdeklaracjaDraft,
  type EdeklaracjaPort,
  type EdeklaracjaReceipt,
} from './index.js';
import {
  GATE_PATH,
  buildRequestUpoEnvelope,
  buildSendDocumentEnvelope,
  buildSendUnsignDocumentEnvelope,
  classifyStatus,
  parseGateResponse,
  type GateLanguage,
  type GateSignatureType,
} from './gate.js';

export type GateErrorCode = 'MODE_DRAFT' | 'NO_DECISION_REF' | 'OUTCOME_UNKNOWN' | 'REJECTED' | 'GATE_ERROR' | 'BAD_REPLY';

export class EdeklaracjaGateError extends Error {
  constructor(
    readonly code: GateErrorCode,
    message: string,
    readonly status?: number,
  ) {
    super(message);
    this.name = 'EdeklaracjaGateError';
  }
}

/** Gotowy dokument XML formularza (budowa tresci per formularz poza zakresem: wymaga schematow MF danego formularza). */
export const HttpEdeklaracjaPayloadSchema = z.strictObject({
  form: z.enum(['VAT-UE', 'PIT-4R', 'CIT-8']),
  xml: z.string().min(20).max(2_000_000),
});
export type HttpEdeklaracjaPayload = z.infer<typeof HttpEdeklaracjaPayloadSchema>;

const AUTH_DATA_RE = /<(?:[A-Za-z0-9_]+:)?DaneAutoryzujace(?:VAP)?[\s>]/;

/** Podpis XAdES/PKCS#7 dokumentu (klucz z SecretStore). Implementacja poza pakietem (ADR 0034). */
export interface DocumentSigner {
  sign(xml: string): Promise<Uint8Array>;
}

export type SigningConfig =
  | { kind: 'authData'; signatureType?: GateSignatureType }
  | { kind: 'xades'; signer: DocumentSigner };

export interface LedgerEntry {
  state: 'sending' | 'sent' | 'accepted';
  refId?: string;
  upo?: string;
}

/** Rejestr zlozen: chroni przed podwojnym zlozeniem. W produkcji ma byc trwaly (Z1 podpina Postgresa). */
export interface FilingLedger {
  get(draftId: string): Promise<LedgerEntry | undefined>;
  put(draftId: string, e: LedgerEntry): Promise<void>;
  delete(draftId: string): Promise<void>;
}

export class InMemoryFilingLedger implements FilingLedger {
  private readonly m = new Map<string, LedgerEntry>();
  async get(id: string) {
    return this.m.get(id);
  }
  async put(id: string, e: LedgerEntry) {
    this.m.set(id, e);
  }
  async delete(id: string) {
    this.m.delete(id);
  }
}

export interface HttpEdeklaracjaOptions {
  transport: HttpTransport;
  mode: 'draft' | 'execute';
  gates?: ModeGates;
  /** Wymagany w trybie execute (referencja decyzji czlowieka). */
  decisionRef?: string;
  signing: SigningConfig;
  ledger?: FilingLedger;
  language?: GateLanguage;
  sleep?: (ms: number) => Promise<void>;
}

export interface UpoResult {
  state: 'pending' | 'accepted';
  status: number;
  statusOpis: string;
  upo?: string;
}

/** Konektor `out`. W trybie draft zero sieci. */
export class HttpEdeklaracjaConnector implements Connector, EdeklaracjaPort {
  readonly name = 'edeklaracje-http';
  readonly direction = 'out' as const;
  readonly mode: 'draft' | 'execute';
  private readonly drafts = new Map<string, { xml: string; sha: string }>();
  private readonly ledger: FilingLedger;

  constructor(private readonly o: HttpEdeklaracjaOptions) {
    assertMode(this.direction, o.mode, o.gates ?? {});
    this.mode = o.mode;
    this.ledger = o.ledger ?? new InMemoryFilingLedger();
  }

  async prepareFiling(period: string, payload: unknown): Promise<EdeklaracjaDraft> {
    if (!PERIOD_RE.test(period)) throw new EdeklaracjaError('INVALID_PERIOD', 'okres RRRR-MM');
    const p = HttpEdeklaracjaPayloadSchema.safeParse(payload);
    if (!p.success) throw new EdeklaracjaError('INVALID_PAYLOAD', 'payload niezgodny ze schematem');
    const xml = p.data.xml;
    if (!/^﻿?\s*(<\?xml[^>]*\?>\s*)?<[A-Za-z0-9_:]*Deklaracja[\s>]/.test(xml)) {
      throw new EdeklaracjaError('INVALID_PAYLOAD', 'korzen dokumentu musi byc elementem Deklaracja');
    }
    if (this.o.signing.kind === 'authData' && !AUTH_DATA_RE.test(xml)) {
      throw new EdeklaracjaError('INVALID_PAYLOAD', 'brak DaneAutoryzujace (wymagane dla sendUnsignDocument)');
    }
    const sha = createHash('sha256').update(xml).digest('hex');
    const draftId = `edeklaracje-${createHash('sha256').update(`${period}|${sha}`).digest('hex').slice(0, 16)}`;
    const reused = this.drafts.has(draftId);
    if (!reused) this.drafts.set(draftId, { xml, sha });
    return { draftId, period, entryCount: 1, payloadSha256: sha, reused };
  }

  async submit(draftId: string, approvedBy: string | null): Promise<EdeklaracjaReceipt> {
    if (approvedBy === null || approvedBy.length === 0) throw new EdeklaracjaError('NOT_APPROVED');
    const d = this.drafts.get(draftId);
    if (!d) throw new EdeklaracjaError('UNKNOWN_DRAFT');
    if (this.mode !== 'execute') throw new EdeklaracjaGateError('MODE_DRAFT', 'tryb draft: wysylka wylaczona');
    if (!this.o.decisionRef) throw new EdeklaracjaGateError('NO_DECISION_REF', 'brak decisionRef');

    const prior = await this.ledger.get(draftId);
    if (prior?.state === 'sent' || prior?.state === 'accepted') {
      return { draftId, receiptRef: prior.refId ?? '', reused: true };
    }
    if (prior?.state === 'sending') {
      throw new EdeklaracjaGateError('OUTCOME_UNKNOWN', 'poprzednia wysylka o nieznanym wyniku: sprawdz w e-Deklaracjach, nie wysylaj ponownie');
    }

    const envelope =
      this.o.signing.kind === 'authData'
        ? buildSendUnsignDocumentEnvelope(d.xml, {
            ...(this.o.language ? { language: this.o.language } : {}),
            ...(this.o.signing.signatureType ? { signatureType: this.o.signing.signatureType } : {}),
          })
        : buildSendDocumentEnvelope(await this.o.signing.signer.sign(d.xml));
    const action = this.o.signing.kind === 'authData' ? 'urn:sendUnsignDocument' : 'urn:sendDocument';

    await this.ledger.put(draftId, { state: 'sending' });
    let res;
    try {
      res = await this.o.transport.request({
        method: 'POST',
        path: GATE_PATH,
        headers: { 'content-type': 'text/xml; charset=UTF-8', soapaction: action },
        body: envelope,
      });
    } catch {
      throw new EdeklaracjaGateError('OUTCOME_UNKNOWN', 'blad sieci/timeout przy wysylce: wynik nieznany, nie powtarzaj automatycznie');
    }
    if (res.status >= 400 && res.status < 500) {
      await this.ledger.delete(draftId);
      throw new ConnectorApiError(mapHttpError('e-deklaracje', res.status, res.headers, draftId, 'send'));
    }
    if (res.status !== 200) {
      throw new EdeklaracjaGateError('OUTCOME_UNKNOWN', `HTTP ${res.status} przy wysylce: wynik nieznany`, res.status);
    }
    const r = parseGateResponse(res.body);
    if (r.fault || r.status === undefined) {
      throw new EdeklaracjaGateError('OUTCOME_UNKNOWN', 'nieczytelna odpowiedz bramki: wynik nieznany');
    }
    const outcome = classifyStatus(r.status);
    if (outcome === 'resend' || outcome === 'gate_error') {
      await this.ledger.delete(draftId);
      throw new EdeklaracjaGateError('GATE_ERROR', `bramka: ${r.status} ${r.statusOpis ?? ''}`.trim(), r.status);
    }
    if (outcome === 'rejected') {
      await this.ledger.delete(draftId);
      throw new EdeklaracjaGateError('REJECTED', `bramka: ${r.status} ${r.statusOpis ?? ''}`.trim(), r.status);
    }
    if (!r.refId) throw new EdeklaracjaGateError('BAD_REPLY', 'brak numeru referencyjnego w odpowiedzi', r.status);
    await this.ledger.put(draftId, { state: 'sent', refId: r.refId });
    return { draftId, receiptRef: r.refId, reused: false };
  }

  /** Pobranie UPO (odczyt, bezpieczny do powtorzen). `pending` = bramka jeszcze przetwarza. */
  async fetchUpo(draftId: string): Promise<UpoResult> {
    const e = await this.ledger.get(draftId);
    if (!e?.refId) throw new EdeklaracjaError('UNKNOWN_DRAFT', 'brak zlozenia z numerem referencyjnym');
    if (e.state === 'accepted' && e.upo) return { state: 'accepted', status: 200, statusOpis: 'UPO z rejestru', upo: e.upo };
    const envelope = buildRequestUpoEnvelope(e.refId, this.o.language);
    const res = await withRetry(
      async () => {
        const x = await this.o.transport.request({
          method: 'POST',
          path: GATE_PATH,
          headers: { 'content-type': 'text/xml; charset=UTF-8', soapaction: 'urn:requestUPO' },
          body: envelope,
        });
        if (x.status !== 200) throw new ConnectorApiError(mapHttpError('e-deklaracje', x.status, x.headers, draftId, 'requestUPO'));
        return x;
      },
      { maxAttempts: 3, baseMs: 500, idempotent: true, ...(this.o.sleep ? { sleep: this.o.sleep } : {}) },
    );
    const r = parseGateResponse(res.body);
    if (r.fault || r.status === undefined) throw new EdeklaracjaGateError('BAD_REPLY', 'nieczytelna odpowiedz requestUPO');
    const outcome = classifyStatus(r.status);
    const desc = r.statusOpis ?? '';
    if (outcome === 'pending' || outcome === 'resend') return { state: 'pending', status: r.status, statusOpis: desc };
    if (outcome === 'accepted' && r.upo) {
      await this.ledger.put(draftId, { state: 'accepted', refId: e.refId, upo: r.upo });
      return { state: 'accepted', status: r.status, statusOpis: desc, upo: r.upo };
    }
    throw new EdeklaracjaGateError(outcome === 'gate_error' ? 'GATE_ERROR' : 'REJECTED', `bramka: ${r.status} ${desc}`.trim(), r.status);
  }
}
