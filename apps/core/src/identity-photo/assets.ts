import { readFile } from 'node:fs/promises';
import { isAbsolute, relative, resolve, sep } from 'node:path';

// Odczyt bajtow zdjecia po assetRef zapisanym przez webhook Omniusa (sciezka wzgledna katalogu wspolnego).
export interface PhotoAssetReader {
  read(assetRef: string): Promise<Buffer | undefined>;
}

const MIME_BY_EXT: Record<string, string> = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp' };

/** Typ MIME z rozszerzenia assetRef; tylko obrazy rastrowe (brak SVG: zero aktywnej tresci). */
export function mimeForAsset(assetRef: string): string | undefined {
  const ext = /\.([A-Za-z0-9]{2,5})$/.exec(assetRef)?.[1]?.toLowerCase();
  return ext ? MIME_BY_EXT[ext] : undefined;
}

/** Czytnik z katalogu glownego; assetRef spoza korzenia (../, absolutny, null byte) jest odrzucany. */
export class FsPhotoAssetReader implements PhotoAssetReader {
  private readonly root: string;
  constructor(root: string) {
    this.root = resolve(root);
  }
  async read(assetRef: string): Promise<Buffer | undefined> {
    if (assetRef.includes('\0') || isAbsolute(assetRef)) return undefined;
    const full = resolve(this.root, assetRef);
    const rel = relative(this.root, full);
    if (rel === '' || rel.startsWith('..') || rel.split(sep).includes('..')) return undefined;
    try {
      return await readFile(full);
    } catch {
      return undefined;
    }
  }
}

export class InMemoryPhotoAssetReader implements PhotoAssetReader {
  constructor(private readonly files: Map<string, Buffer> = new Map()) {}
  set(assetRef: string, bytes: Buffer): void {
    this.files.set(assetRef, bytes);
  }
  async read(assetRef: string): Promise<Buffer | undefined> {
    return this.files.get(assetRef);
  }
}
