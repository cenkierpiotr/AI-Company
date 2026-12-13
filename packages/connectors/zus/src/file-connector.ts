// K7: konektor ZUS w trybie plikowym. ZUS nie udostepnia otwartego REST API dla integratorow (patrz ADR 0035):
// interfejs bezposredni to SOAP z przesylka podpisana kwalifikowanie, wymagajaca konta technicznego i certyfikatu.
// Dlatego konektor generuje plik KEDU do recznego wgrania (Platnik / PUE) i NIE wykonuje zadnych wywolan sieciowych.
import { createHash } from 'node:crypto';
import { assertMode, type Connector } from '@acos/connector-sdk';
import {
  PERIOD_RE,
  ZusError,
  type ZusDraft,
  type ZusPort,
  type ZusReceipt,
} from './index.js';
import { buildKeduDra, ZusKeduPayloadSchema, type KeduFile } from './kedu.js';

export interface ZusKeduDraft extends ZusDraft {
  file: KeduFile;
}

/** Konektor `out`, tryb `draft`. Zero sieci. `submit` = zatwierdzone przekazanie pliku do recznego wgrania. */
export class ZusKeduFileConnector implements Connector, ZusPort {
  readonly name = 'zus-kedu-file';
  readonly direction = 'out' as const;
  readonly mode = 'draft' as const;
  readonly files = new Map<string, KeduFile & { period: string }>();
  readonly handovers = new Map<string, ZusReceipt>();

  constructor() {
    assertMode(this.direction, this.mode);
  }

  async prepareFiling(period: string, payload: unknown): Promise<ZusKeduDraft> {
    if (!PERIOD_RE.test(period)) throw new ZusError('INVALID_PERIOD', 'okres RRRR-MM');
    const parsed = ZusKeduPayloadSchema.safeParse(payload);
    if (!parsed.success) throw new ZusError('INVALID_PAYLOAD', 'payload KEDU niezgodny ze schematem');
    const file = buildKeduDra(period, parsed.data);
    const draftId = `zus-kedu-${createHash('sha256').update(`${period}|${file.sha256}`).digest('hex').slice(0, 16)}`;
    const reused = this.files.has(draftId);
    if (!reused) this.files.set(draftId, { ...file, period });
    return { draftId, period, entryCount: parsed.data.insuredCount, payloadSha256: file.sha256, reused, file };
  }

  /**
   * Wymaga approvedBy. Receipt to NIE potwierdzenie ZUS: `receiptRef` zaczyna sie od `MANUAL-UPLOAD-`
   * i oznacza tylko, ze plik zostal zatwierdzony do recznego wgrania. UPO/UPP pobiera czlowiek z PUE.
   */
  async submit(draftId: string, approvedBy: string | null): Promise<ZusReceipt> {
    if (approvedBy === null || approvedBy.length === 0) throw new ZusError('NOT_APPROVED');
    const f = this.files.get(draftId);
    if (!f) throw new ZusError('UNKNOWN_DRAFT');
    const prior = this.handovers.get(draftId);
    if (prior) return { ...prior, reused: true };
    const r: ZusReceipt = { draftId, receiptRef: `MANUAL-UPLOAD-${f.sha256.slice(0, 10)}`, reused: false };
    this.handovers.set(draftId, r);
    return r;
  }
}
