import { createHash } from 'node:crypto';
import { buildAiLabelSidecar, embedAiLabel, sidecarRef } from './image-label.js';
import type { PhotoStore } from './store.js';

export type PhotoGender = 'K' | 'M';

export interface ManifestEntry {
  id: string;
  gender: PhotoGender;
  age: number;
}

export interface ImportIdentity {
  id: string;
  /** Plec, jesli znana (K/M); brak pola = kolejnosc. */
  gender?: PhotoGender;
  /** Tozsamosc ma juz zdjecie (dowolnego statusu poza failed): nie przydzielamy kolejnego. */
  hasPhoto: boolean;
}

export interface ImportFs {
  readFile(path: string): Promise<Buffer>;
  /** Kopiuje plik do katalogu zasobow; zwraca true gdy zapisano, false gdy istnial z tym samym hashem. */
  copyIn(srcPath: string, destRel: string, sha256: string): Promise<boolean>;
  /** Zapis bajtow (z etykieta AI w metadanych) pod sciezka wzgledna; wymagane przy ImportDeps.labelImages. */
  writeIn?(destRel: string, bytes: Buffer, sha256: string): Promise<boolean>;
}

export interface ImportDeps {
  store: PhotoStore;
  fs: ImportFs;
  photosDir: string;
  /** Osadzaj etykiete AI w metadanych obrazu (XMP) i sidecar JSON (ACOS_IMAGE_AI_METADATA_ENABLED=1). Domyslnie wylaczone. */
  labelImages?: boolean;
}

export interface ImportItem {
  photoId: string;
  status: 'assigned' | 'already_imported' | 'pool' | 'missing_file';
  identityId?: string;
  assetRef?: string;
}

export interface ImportReport {
  assigned: number;
  alreadyImported: number;
  pool: number;
  missingFile: number;
  items: ImportItem[];
}

export const importJobId = (photoId: string): string => `import-${photoId}`;
export const importAssetRef = (photoId: string): string => `agents/${photoId}.jpg`;

export function parseManifest(json: unknown): ManifestEntry[] {
  if (!Array.isArray(json)) throw new Error('Manifest musi byc tablica.');
  const out: ManifestEntry[] = [];
  for (const e of json as Record<string, unknown>[]) {
    const id = e['id'];
    const gender = e['gender'];
    const age = e['age'];
    if (typeof id !== 'string' || !/^p\d{4,}$/.test(id)) throw new Error(`Niepoprawne id w manifescie: ${String(id)}`);
    if (gender !== 'K' && gender !== 'M') throw new Error(`Niepoprawna plec dla ${id}.`);
    out.push({ id, gender, age: typeof age === 'number' ? age : 0 });
  }
  return out.sort((a, b) => a.id.localeCompare(b.id));
}

/**
 * Deterministyczne mapowanie: tozsamosci w podanej kolejnosci (bez zdjecia), pula zdjec posortowana po id.
 * Znana plec: pierwsze wolne zdjecie tej plci, a gdy zabraknie, pierwsze wolne. Nieznana plec: pierwsze wolne.
 */
export function planAssignments(identities: ImportIdentity[], pool: ManifestEntry[]): Map<string, string> {
  const free = [...pool];
  const out = new Map<string, string>();
  for (const idn of identities) {
    if (idn.hasPhoto || free.length === 0) continue;
    let idx = idn.gender ? free.findIndex((p) => p.gender === idn.gender) : 0;
    if (idx < 0) idx = 0;
    const [pick] = free.splice(idx, 1);
    if (pick) out.set(pick.id, idn.id);
  }
  return out;
}

export async function importPhotos(deps: ImportDeps, manifest: ManifestEntry[], identities: ImportIdentity[]): Promise<ImportReport> {
  const items: ImportItem[] = [];
  const pool: ManifestEntry[] = [];
  for (const m of manifest) {
    const existing = await deps.store.get(importJobId(m.id));
    if (existing) items.push({ photoId: m.id, status: 'already_imported', identityId: existing.identityId, ...(existing.assetRef ? { assetRef: existing.assetRef } : {}) });
    else pool.push(m);
  }
  const plan = planAssignments(identities, pool);
  for (const m of pool) {
    const identityId = plan.get(m.id);
    if (!identityId) {
      items.push({ photoId: m.id, status: 'pool' });
      continue;
    }
    const src = `${deps.photosDir}/${m.id}.jpg`;
    let bytes: Buffer;
    try {
      bytes = await deps.fs.readFile(src);
    } catch {
      items.push({ photoId: m.id, status: 'missing_file' });
      continue;
    }
    const assetRef = importAssetRef(m.id);
    let sha = createHash('sha256').update(bytes).digest('hex');
    if (deps.labelImages === true && deps.fs.writeIn) {
      const labeled = embedAiLabel(bytes);
      sha = createHash('sha256').update(labeled.bytes).digest('hex');
      await deps.fs.writeIn(assetRef, labeled.bytes, sha);
      const side = Buffer.from(JSON.stringify(buildAiLabelSidecar(assetRef, sha)), 'utf8');
      await deps.fs.writeIn(sidecarRef(assetRef), side, createHash('sha256').update(side).digest('hex'));
    } else {
      await deps.fs.copyIn(src, assetRef, sha);
    }
    await deps.store.create({ jobId: importJobId(m.id), identityId, status: 'requested' });
    await deps.store.complete(importJobId(m.id), { assetRef, assetSha256: sha });
    items.push({ photoId: m.id, status: 'assigned', identityId, assetRef });
  }
  const count = (s: ImportItem['status']): number => items.filter((i) => i.status === s).length;
  return { assigned: count('assigned'), alreadyImported: count('already_imported'), pool: count('pool'), missingFile: count('missing_file'), items };
}
