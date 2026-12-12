import type { Clock } from '@acos/contracts';
import { randomBytes, randomUUID } from 'node:crypto';

// Magazyn zgłoszeń nieprawidłowości i rekordów szkoleń AI literacy.
// whistle_reports trzyma wyłącznie szyfrogram (referencja do zaszyfrowanego rekordu + kopia
// koperty AES-GCM), numer sprawy, status i terminy; żadnych danych identyfikujących zgłaszającego.

export type WhistleStatus = 'new' | 'acknowledged' | 'closed';

export interface StoredReport {
  id: string;
  caseNumber: string;
  receivedAt: Date;
  /** Koperta AES-GCM (wersja | nonce | ciphertext | tag) zapisana w kolumnie ciphertext. */
  ciphertext: Buffer;
  /** Referencja do rekordu vault z tą samą treścią (kanał odczytu compliance). */
  vaultRef: string;
  status: WhistleStatus;
  /** Termin potwierdzenia przyjęcia; NULL po potwierdzeniu. */
  ackDueAt: Date | undefined;
}

export interface LiteracyRecord {
  id: string;
  personId: string;
  module: string;
  completedAt: Date;
}

export interface NewReport {
  caseNumber: string;
  ciphertext: Buffer;
  vaultRef: string;
  ackDueAt: Date;
}

export interface WhistleStore {
  /** Zapisuje zgłoszenie (szyfrogram + referencja vault); numer sprawy unikalny. */
  insertReport(r: NewReport): Promise<{ id: string }>;
  /** Lista metadanych zgłoszeń (bez szyfrogramów), najnowsze pierwsze. */
  listReports(): Promise<Omit<StoredReport, 'ciphertext' | 'vaultRef'>[]>;
  /** Pełny rekord po id (dla odczytu treści przez uprawnioną rolę). */
  findReport(id: string): Promise<StoredReport | undefined>;
  /** Numer sprawy na metadane (weryfikacja statusu bez logowania, bez treści). */
  findByCaseNumber(caseNumber: string): Promise<Omit<StoredReport, 'ciphertext' | 'vaultRef'> | undefined>;
  /** Potwierdzenie przyjęcia: status acknowledged, termin zerowany. */
  acknowledgeReport(id: string): Promise<boolean>;
  /** Zapis rekordu szkolenia (idempotentny: UNIQUE person_id + module). */
  upsertLiteracy(personId: string, module: string, completedAt: Date): Promise<{ id: string }>;
  /** Rekordy szkoleń jednej osoby (widok osobisty). */
  listLiteracy(personId: string): Promise<LiteracyRecord[]>;
  /** Wszystkie rekordy szkoleń (CRUD admina). */
  listAllLiteracy(): Promise<LiteracyRecord[]>;
}

/** Losowy numer sprawy: prefiks WH + 16 znaków z alfabetu bez znikających par liter/cyfr. */
export function anonymizeCaseNumber(): string {
  const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const bytes = randomBytes(16);
  let code = '';
  for (const b of bytes) code += ALPHABET[b % ALPHABET.length];
  return `WH-${code}`;
}

export class InMemoryWhistleStore implements WhistleStore {
  readonly reports: StoredReport[] = [];
  readonly literacy: LiteracyRecord[] = [];

  constructor(private readonly clock: Clock, private readonly settings?: unknown) {}

  async insertReport(r: NewReport): Promise<{ id: string }> {
    const id = randomUUID();
    this.reports.unshift({
      id,
      caseNumber: r.caseNumber,
      receivedAt: this.clock.now(),
      ciphertext: r.ciphertext,
      vaultRef: r.vaultRef,
      status: 'new',
      ackDueAt: r.ackDueAt,
    });
    void this.settings;
    return { id };
  }

  async listReports(): Promise<Omit<StoredReport, 'ciphertext' | 'vaultRef'>[]> {
    return this.reports.map(({ ciphertext: _c, vaultRef: _v, ...rest }) => {
      void _c;
      void _v;
      return rest;
    });
  }

  async findReport(id: string): Promise<StoredReport | undefined> {
    const r = this.reports.find((x) => x.id === id);
    return r ? { ...r } : undefined;
  }

  async findByCaseNumber(caseNumber: string): Promise<Omit<StoredReport, 'ciphertext' | 'vaultRef'> | undefined> {
    const r = this.reports.find((x) => x.caseNumber === caseNumber);
    if (!r) return undefined;
    return { id: r.id, caseNumber: r.caseNumber, receivedAt: r.receivedAt, status: r.status, ackDueAt: r.ackDueAt };
  }

  async acknowledgeReport(id: string): Promise<boolean> {
    const r = this.reports.find((x) => x.id === id);
    if (!r) return false;
    r.status = 'acknowledged';
    r.ackDueAt = undefined;
    return true;
  }

  async upsertLiteracy(personId: string, module: string, completedAt: Date): Promise<{ id: string }> {
    const existing = this.literacy.find((r) => r.personId === personId && r.module === module);
    if (existing) {
      existing.completedAt = completedAt;
      return { id: existing.id };
    }
    const id = randomUUID();
    this.literacy.push({ id, personId, module, completedAt });
    return { id };
  }

  async listLiteracy(personId: string): Promise<LiteracyRecord[]> {
    return this.literacy.filter((r) => r.personId === personId).map((r) => ({ ...r }));
  }

  async listAllLiteracy(): Promise<LiteracyRecord[]> {
    return this.literacy.map((r) => ({ ...r }));
  }
}
