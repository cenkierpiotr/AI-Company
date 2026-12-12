import type { CanvasContentPort } from './pg-canvas.js';

// Adapter CanvasContentPort na pii_vault: tresc pol dokumentu (JSON) laduje jako jeden zaszyfrowany rekord,
// a content_ref w canvas_documents to uuid tego rekordu (FK z migracji 0125, nowa migracja niepotrzebna).
// Kazda edycja tworzy nowy rekord (vault jest append-only); stary zostaje jako historia wersji.
// Minimalny port vaultu: PiiVaultRepo z @acos/db spelnia go strukturalnie.
export interface CanvasVault {
  write(subjectId: string, field: string, value: string): Promise<{ id: string }>;
  read(id: string): Promise<string>;
}

// Staly podmiot tresci Canvas (jak whistle): dokumenty nie niosa tozsamosci osoby, wiec jeden klucz instancji.
export const CANVAS_CONTENT_SUBJECT = '00000000-0000-5000-8000-0000000000c1';
export const CANVAS_CONTENT_FIELD = 'canvas.fields';

const BAD_FORMAT = 'Tresc Canvas w vaultcie ma nieprawidlowy format.';

export class PiiVaultCanvasContent implements CanvasContentPort {
  constructor(
    private readonly vault: CanvasVault,
    private readonly subjectId: string = CANVAS_CONTENT_SUBJECT,
  ) {}

  async put(fields: Record<string, string>): Promise<string> {
    const { id } = await this.vault.write(this.subjectId, CANVAS_CONTENT_FIELD, JSON.stringify(fields));
    return id;
  }

  async get(ref: string): Promise<Record<string, string>> {
    const parsed: unknown = JSON.parse(await this.vault.read(ref));
    if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error(BAD_FORMAT);
    const out: Record<string, string> = {};
    for (const [k, v] of Object.entries(parsed as Record<string, unknown>)) {
      if (typeof v !== 'string') throw new Error(BAD_FORMAT);
      out[k] = v;
    }
    return out;
  }
}
