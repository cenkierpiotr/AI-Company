// M5-T02 / M5-T04: modele widokow rejestru dokumentow i wyszukiwania wiedzy (ksztalt odpowiedzi API core).

export type DocStatus = 'draft' | 'in_review' | 'approved' | 'archived';

export interface DocumentListed {
  id: string;
  number: string;
  doc_type: string;
  title: string;
  classification: 'public' | 'internal' | 'confidential' | 'restricted';
  status: DocStatus;
  retention_class: string;
  created_at: string;
}

export interface DocumentVersionView {
  id: string;
  version_num: number;
  checksum_sha256: string;
  signed_by_person_id: string | null;
  created_by_actor: string;
  created_at: string;
  meta?: Record<string, string>;
}

export interface WorkflowStepView {
  step_no: number;
  required_role: string;
  status: 'pending' | 'approved' | 'rejected';
  decided_by_person_id: string | null;
}

export interface KbHitView {
  chunk_id: string;
  article_id: string;
  title: string;
  snippet: string;
  score: number;
  trust: 'trusted' | 'untrusted';
}

export const STATUS_PL: Record<DocStatus, string> = {
  draft: 'szkic',
  in_review: 'w akceptacji',
  approved: 'zatwierdzony',
  archived: 'zarchiwizowany',
};

export const CLASSIFICATION_PL: Record<DocumentListed['classification'], string> = {
  public: 'publiczny',
  internal: 'wewnętrzny',
  confidential: 'poufny',
  restricted: 'ograniczony',
};

export function filterByStatus(docs: DocumentListed[], status: DocStatus | 'all'): DocumentListed[] {
  return status === 'all' ? docs : docs.filter((d) => d.status === status);
}

export interface MetaChange {
  field: string;
  from: string | undefined;
  to: string | undefined;
}

// Lista roznic metadanych miedzy kolejnymi wersjami (wynik od najnowszej do najstarszej).
export function versionDiffs(versions: DocumentVersionView[]): { version: DocumentVersionView; changes: MetaChange[] }[] {
  const asc = [...versions].sort((a, b) => a.version_num - b.version_num);
  const out = asc.map((v, i) => {
    const prev = i > 0 ? asc[i - 1] : undefined;
    const keys = new Set([...Object.keys(prev?.meta ?? {}), ...Object.keys(v.meta ?? {})]);
    const changes: MetaChange[] = [];
    for (const field of [...keys].sort()) {
      const from = prev?.meta?.[field];
      const to = v.meta?.[field];
      if (from !== to) changes.push({ field, from, to });
    }
    if (prev && prev.checksum_sha256 !== v.checksum_sha256) changes.push({ field: 'checksum_sha256', from: prev.checksum_sha256, to: v.checksum_sha256 });
    return { version: v, changes };
  });
  return out.reverse();
}

export function sortHits(hits: KbHitView[]): KbHitView[] {
  return [...hits].sort((a, b) => b.score - a.score || a.chunk_id.localeCompare(b.chunk_id));
}
