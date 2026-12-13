// K6: klient Bramki JPK (REST, Azure Blob) wg "Specyfikacja interfejsow JPK" v4.0 (odczyt 2026-12-12).
// Zbudowany wg dokumentacji, niezweryfikowany na zywo. Zasady: wysylka tylko w execute z decisionRef i approvedBy;
// InitUploadSigned i FinishUpload NIE sa powtarzane automatycznie (MF odrzuca duplikat kodem 170, ale wynik
// niepewny = czlowiek sprawdza); retry tylko dla PUT bloba i GET Status (idempotentne).
// Certyfikat/klucz podpisu zostaja w `MetadataSigner` (SecretStore), nigdy w kodzie.
import { createHash } from 'node:crypto';
import {
  ConnectorApiError,
  assertMode,
  mapHttpError,
  withRetry,
  type Connector,
  type HttpTransport,
  type ModeGates,
} from '@acos/connector-sdk';
import { JpkError, PERIOD_RE, type JpkDraft, type JpkPort, type JpkReceipt } from './index.js';
import { API_VERSION } from './manifest.js';
import { buildInitUploadXml, packageJpk, type PackagedJpk } from './package.js';
import { V7M3_SCHEMA_VERSION, buildJpkV7m3, type V7m3Taxpayer } from './v7m3.js';

export const GATE_PROD_URL = 'https://e-dokumenty.mf.gov.pl';
export const GATE_TEST_URL = 'https://test-e-dokumenty.mf.gov.pl';
export { API_VERSION };

export type JpkGateErrorCode = 'MODE_DRAFT' | 'NO_DECISION_REF' | 'OUTCOME_UNKNOWN' | 'REJECTED' | 'BAD_REPLY';

export class JpkGateError extends Error {
  constructor(
    readonly code: JpkGateErrorCode,
    message: string,
    readonly status?: number,
  ) {
    super(message);
    this.name = 'JpkGateError';
  }
}

/** Podpis XAdES-BES metadanych InitUpload (klucz z SecretStore). Implementacja poza pakietem (ADR 0034). */
export interface MetadataSigner {
  sign(initUploadXml: string): Promise<string>;
}

/** Wysylka bloba pod adres SAS z odpowiedzi InitUploadSigned (host Azure, poza transportem MF). */
export interface BlobUploader {
  put(url: string, headers: Record<string, string>, body: Uint8Array): Promise<{ status: number; body: string; headers: Record<string, string> }>;
}

export interface JpkLedgerEntry {
  state: 'sending' | 'sent' | 'accepted';
  refId?: string;
  upo?: string;
}
export interface JpkLedger {
  get(id: string): Promise<JpkLedgerEntry | undefined>;
  put(id: string, e: JpkLedgerEntry): Promise<void>;
  delete(id: string): Promise<void>;
}
export class InMemoryJpkLedger implements JpkLedger {
  private readonly m = new Map<string, JpkLedgerEntry>();
  async get(id: string) {
    return this.m.get(id);
  }
  async put(id: string, e: JpkLedgerEntry) {
    this.m.set(id, e);
  }
  async delete(id: string) {
    this.m.delete(id);
  }
}

export interface HttpJpkOptions {
  transport: HttpTransport;
  uploader: BlobUploader;
  signer: MetadataSigner;
  mode: 'draft' | 'execute';
  gates?: ModeGates;
  decisionRef?: string;
  taxpayer: V7m3Taxpayer;
  mfPublicKeyPem: string;
  ledger?: JpkLedger;
  sleep?: (ms: number) => Promise<void>;
  now?: () => Date;
  randomBytes?: (n: number) => Buffer;
}

export interface JpkUpoResult {
  state: 'pending' | 'accepted';
  code: number;
  description: string;
  upo?: string;
}

interface InitReply {
  ReferenceNumber: string;
  RequestToUploadFileList: Array<{ BlobName: string; FileName: string; Url: string; Method: string; HeaderList: Array<{ Key: string; Value: string }> }>;
}

const json = (b: string): unknown => {
  try {
    return JSON.parse(b);
  } catch {
    return undefined;
  }
};

export class HttpJpkConnector implements Connector, JpkPort {
  readonly name = 'jpk-http';
  readonly direction = 'out' as const;
  readonly mode: 'draft' | 'execute';
  private readonly drafts = new Map<string, { period: string; xml: string }>();
  private readonly ledger: JpkLedger;

  constructor(private readonly o: HttpJpkOptions) {
    assertMode(this.direction, o.mode, o.gates ?? {});
    this.mode = o.mode;
    this.ledger = o.ledger ?? new InMemoryJpkLedger();
  }

  async prepareFiling(period: string, payload: unknown): Promise<JpkDraft> {
    if (!PERIOD_RE.test(period)) throw new JpkError('INVALID_PERIOD', 'okres RRRR-MM');
    // eslint-disable-next-line no-restricted-syntax -- Zegar wstrzykiwany/tematy z kontraktu: wyjatek swiadomy
    const { xml, salesCount, purchaseCount } = buildJpkV7m3(period, payload, this.o.taxpayer, this.o.now?.() ?? new Date());
    // Skrot liczony bez DataWytworzeniaJPK, aby ten sam okres i tresc dawaly ten sam szkic.
    const stable = xml.replace(/<DataWytworzeniaJPK>[^<]*<\/DataWytworzeniaJPK>/, '');
    const payloadSha256 = createHash('sha256').update(stable).digest('hex');
    const draftId = `jpk-${createHash('sha256').update(`${period}|${payloadSha256}`).digest('hex').slice(0, 16)}`;
    const reused = this.drafts.has(draftId);
    if (!reused) this.drafts.set(draftId, { period, xml });
    return { draftId, period, entryCount: salesCount + purchaseCount, payloadSha256, reused };
  }

  async submit(draftId: string, approvedBy: string | null): Promise<JpkReceipt> {
    if (approvedBy === null || approvedBy.length === 0) throw new JpkError('NOT_APPROVED');
    const d = this.drafts.get(draftId);
    if (!d) throw new JpkError('UNKNOWN_DRAFT');
    if (this.mode !== 'execute') throw new JpkGateError('MODE_DRAFT', 'tryb draft: wysylka wylaczona');
    if (!this.o.decisionRef) throw new JpkGateError('NO_DECISION_REF', 'brak decisionRef');
    const prior = await this.ledger.get(draftId);
    if (prior?.state === 'sent' || prior?.state === 'accepted') return { draftId, receiptRef: prior.refId ?? '', reused: true };
    if (prior?.state === 'sending') {
      throw new JpkGateError('OUTCOME_UNKNOWN', 'poprzednia wysylka o nieznanym wyniku: sprawdz w bramce JPK, nie wysylaj ponownie');
    }

    const fileName = `JPK_V7M3_${d.period}.xml`;
    const pkg: PackagedJpk = packageJpk(fileName, d.xml, {
      mfPublicKeyPem: this.o.mfPublicKeyPem,
      ...(this.o.randomBytes ? { randomBytes: this.o.randomBytes } : {}),
    });
    const signed = await this.o.signer.sign(buildInitUploadXml(pkg, 'JPK_V7M (3)', V7M3_SCHEMA_VERSION));

    await this.ledger.put(draftId, { state: 'sending' });
    let init;
    try {
      init = await this.o.transport.request({
        method: 'POST',
        path: '/api/Storage/InitUploadSigned',
        headers: { 'content-type': 'application/xml' },
        body: signed,
      });
    } catch {
      throw new JpkGateError('OUTCOME_UNKNOWN', 'blad sieci przy InitUploadSigned: wynik nieznany');
    }
    if (init.status === 400 || init.status === 401 || init.status === 403 || init.status === 422) {
      await this.ledger.delete(draftId);
      const j = json(init.body) as { Code?: number } | undefined;
      throw new JpkGateError('REJECTED', `InitUploadSigned odrzucone (kod ${j?.Code ?? init.status})`, init.status);
    }
    if (init.status === 429) {
      await this.ledger.delete(draftId);
      throw new ConnectorApiError(mapHttpError('jpk', init.status, init.headers, draftId, 'InitUploadSigned'));
    }
    if (init.status !== 200) throw new JpkGateError('OUTCOME_UNKNOWN', `HTTP ${init.status} przy InitUploadSigned`, init.status);
    const ir = json(init.body) as InitReply | undefined;
    const item = ir?.RequestToUploadFileList?.[0];
    if (!ir?.ReferenceNumber || !item) throw new JpkGateError('BAD_REPLY', 'nieczytelna odpowiedz InitUploadSigned');

    const headers: Record<string, string> = {};
    for (const h of item.HeaderList ?? []) headers[h.Key] = h.Value;
    const put = await withRetry(
      async () => {
        const r = await this.o.uploader.put(item.Url, headers, pkg.part);
        if (r.status !== 201) throw new ConnectorApiError(mapHttpError('jpk-blob', r.status, r.headers, draftId, 'PutBlob'));
        return r;
      },
      { maxAttempts: 3, baseMs: 500, idempotent: true, ...(this.o.sleep ? { sleep: this.o.sleep } : {}) },
    );
    void put;

    let fin;
    try {
      fin = await this.o.transport.request({
        method: 'POST',
        path: '/api/Storage/FinishUpload',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ ReferenceNumber: ir.ReferenceNumber, AzureBlobNameList: [item.BlobName] }),
      });
    } catch {
      await this.ledger.put(draftId, { state: 'sending', refId: ir.ReferenceNumber });
      throw new JpkGateError('OUTCOME_UNKNOWN', 'blad sieci przy FinishUpload: wynik nieznany', undefined);
    }
    if (fin.status !== 200) {
      throw new JpkGateError('OUTCOME_UNKNOWN', `HTTP ${fin.status} przy FinishUpload`, fin.status);
    }
    await this.ledger.put(draftId, { state: 'sent', refId: ir.ReferenceNumber });
    return { draftId, receiptRef: ir.ReferenceNumber, reused: false };
  }

  /** Status i UPO (GET, bezpieczny do powtorzen). */
  async fetchUpo(draftId: string): Promise<JpkUpoResult> {
    const e = await this.ledger.get(draftId);
    if (!e?.refId) throw new JpkError('UNKNOWN_DRAFT', 'brak zlozenia z numerem referencyjnym');
    if (e.state === 'accepted' && e.upo) return { state: 'accepted', code: 200, description: 'UPO z rejestru', upo: e.upo };
    if (!/^[A-Za-z0-9]{8,64}$/.test(e.refId)) throw new JpkGateError('BAD_REPLY', 'niepoprawny numer referencyjny');
    const res = await withRetry(
      async () => {
        const x = await this.o.transport.request({ method: 'GET', path: `/api/Storage/Status/${e.refId}` });
        if (x.status !== 200) throw new ConnectorApiError(mapHttpError('jpk', x.status, x.headers, draftId, 'Status'));
        return x;
      },
      { maxAttempts: 3, baseMs: 500, idempotent: true, ...(this.o.sleep ? { sleep: this.o.sleep } : {}) },
    );
    const j = json(res.body) as { Code?: number; Description?: string; Upo?: string } | undefined;
    if (typeof j?.Code !== 'number') throw new JpkGateError('BAD_REPLY', 'nieczytelna odpowiedz Status');
    const description = j.Description ?? '';
    if (j.Code === 100 || j.Code === 101 || j.Code === 120) return { state: 'pending', code: j.Code, description };
    if (j.Code === 200 && j.Upo) {
      await this.ledger.put(draftId, { state: 'accepted', refId: e.refId, upo: j.Upo });
      return { state: 'accepted', code: 200, description, upo: j.Upo };
    }
    throw new JpkGateError('REJECTED', `bramka JPK: ${j.Code} ${description}`.trim(), j.Code);
  }
}
