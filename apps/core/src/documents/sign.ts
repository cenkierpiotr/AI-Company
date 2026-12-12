import { createHash } from 'node:crypto';
import { createError, type AuditSink, type Clock } from '@acos/contracts';
import type { Actor, Fail, PeopleLookup } from './service.js';
import type { DocumentRepo, DocumentVersion } from './repo.js';

// M5-T06, ADR-0014: podpis wewnetrzny = SHA-256 PDF + akceptacja czlowieka z kroku Accountable.
// Podpis kwalifikowany (XAdES/PAdES) doczepiany jako blob, zwiazany ze skrotem wersji.
// Nie walidujemy lancucha certyfikatow w M5 (odlozone, patrz ADR). Agent nigdy nie podpisuje.

/** Wasny, waski port zapisu blobow (apps/core nie zalezy od @acos/storage); BlobStore go spelnia przez adapter. */
export interface BlobPort {
  put(key: string, bytes: Uint8Array): Promise<void>;
}

export interface SignDeps {
  repo: DocumentRepo;
  people: PeopleLookup;
  audit: AuditSink;
  blobs: BlobPort;
  clock: Clock;
}

export type ExternalFormat = 'xades' | 'pades';

const sha256Hex = (b: Uint8Array): string => createHash('sha256').update(b).digest('hex');

export class DocumentSigner {
  constructor(private readonly d: SignDeps) {}

  private fail(code: 'VALIDATION_FAILED' | 'FORBIDDEN' | 'NOT_FOUND' | 'CONFLICT', message: string, cid: string): Fail {
    return { ok: false, error: createError({ code, message, correlation_id: cid }) };
  }

  /** Aktywny czlowiek albo odmowa z wpisem do audytu. */
  private async requireHuman(actor: Actor, documentId: string, cid: string): Promise<Fail | null> {
    const p = await this.d.people.get(actor.personId);
    if (p && p.kind === 'human' && p.isActive) return null;
    await this.d.audit.append({
      actor: { kind: p?.kind === 'agent' ? 'agent' : 'human', id: actor.personId },
      action: 'document.sign_denied',
      meta: { target_id: documentId, correlation_id: cid, result: 'denied', reason_code: 'FORBIDDEN' },
    });
    return this.fail('FORBIDDEN', 'Podpisuje wylacznie aktywny czlowiek', cid);
  }

  /** Podpis wewnetrzny aktualnej wersji dokumentu zatwierdzonego; `pdf` musi miec skrot wersji. */
  async sign(actor: Actor, documentId: string, pdf: Uint8Array, cid: string): Promise<{ ok: true; version: DocumentVersion; sha256: string } | Fail> {
    const denied = await this.requireHuman(actor, documentId, cid);
    if (denied) return denied;
    const doc = await this.d.repo.getDocument(documentId);
    if (!doc) return this.fail('NOT_FOUND', 'Nie znaleziono dokumentu', cid);
    if (doc.status !== 'approved') return this.fail('CONFLICT', 'Podpis mozliwy tylko po zatwierdzeniu dokumentu', cid);
    const steps = await this.d.repo.listSteps(documentId);
    const accountable = steps.find((s) => s.isAccountable);
    if (!accountable || accountable.status !== 'approved' || accountable.decidedByPersonId !== actor.personId) {
      return this.fail('FORBIDDEN', 'Podpisuje osoba, ktora zatwierdzila krok Accountable', cid);
    }
    const version = (await this.d.repo.listVersions(documentId)).find((v) => v.id === doc.currentVersionId);
    if (!version) return this.fail('NOT_FOUND', 'Nie znaleziono wersji dokumentu', cid);
    if (version.signedByPersonId !== null || version.signatureBlobKey !== null) return this.fail('CONFLICT', 'Wersja jest juz podpisana', cid);
    const hash = sha256Hex(pdf);
    if (hash !== version.checksumSha256) return this.fail('CONFLICT', 'Skrot PDF nie zgadza sie ze skrotem wersji', cid);
    const key = `signatures/${documentId}/${version.id}.internal.json`;
    const record = { algorithm: 'sha256', sha256: hash, signed_by: actor.personId, signed_at: this.d.clock.now().toISOString(), document_id: documentId, version_id: version.id };
    await this.d.blobs.put(key, new TextEncoder().encode(JSON.stringify(record)));
    if (!(await this.d.repo.signVersion(version.id, actor.personId, key))) return this.fail('CONFLICT', 'Wersja jest juz podpisana', cid);
    await this.d.audit.append({
      actor: { kind: 'human', id: actor.personId }, action: 'document.signed',
      meta: { target_id: documentId, version_id: version.id, sha256: hash, kind: 'internal', result: 'ok', correlation_id: cid },
    });
    return { ok: true, version: { ...version, signedByPersonId: actor.personId, signatureBlobKey: key }, sha256: hash };
  }

  /**
   * Doczepia kontener podpisu kwalifikowanego. Kontener musi zawierac skrot wersji (hex lub base64 jako DigestValue);
   * to wiazanie sprawdzamy, kryptografii certyfikatu nie (odlozone, ADR-0014).
   */
  async attachExternalSignature(
    actor: Actor, documentId: string, versionId: string, container: Uint8Array, format: ExternalFormat, cid: string,
  ): Promise<{ ok: true; version: DocumentVersion; blobKey: string } | Fail> {
    const denied = await this.requireHuman(actor, documentId, cid);
    if (denied) return denied;
    const version = await this.d.repo.getVersion(versionId);
    if (!version || version.documentId !== documentId) return this.fail('NOT_FOUND', 'Nie znaleziono wersji dokumentu', cid);
    if (version.signedByPersonId !== null || version.signatureBlobKey !== null) return this.fail('CONFLICT', 'Wersja jest juz podpisana', cid);
    const hash = version.checksumSha256;
    const text = Buffer.from(container).toString('latin1');
    const b64 = Buffer.from(hash, 'hex').toString('base64');
    if (!text.toLowerCase().includes(hash) && !text.includes(b64)) {
      return this.fail('VALIDATION_FAILED', 'Kontener podpisu nie odwoluje sie do skrotu tej wersji', cid);
    }
    const key = `signatures/${documentId}/${version.id}.${format}`;
    await this.d.blobs.put(key, container);
    if (!(await this.d.repo.signVersion(version.id, actor.personId, key))) return this.fail('CONFLICT', 'Wersja jest juz podpisana', cid);
    await this.d.audit.append({
      actor: { kind: 'human', id: actor.personId }, action: 'document.signed',
      meta: { target_id: documentId, version_id: version.id, sha256: hash, kind: 'qualified', format, result: 'ok', correlation_id: cid },
    });
    return { ok: true, version: { ...version, signedByPersonId: actor.personId, signatureBlobKey: key }, blobKey: key };
  }
}
