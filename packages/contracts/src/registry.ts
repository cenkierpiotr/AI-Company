import { z } from 'zod';

export interface SchemaEntry {
  type: string;
  version: string;
  schema: z.ZodObject;
}

const SEMVER = /^(\d+)\.(\d+)\.(\d+)$/;

function parseVersion(v: unknown): [number, number, number] {
  const m = typeof v === 'string' ? SEMVER.exec(v) : null;
  if (!m) throw new Error(`Niepoprawna wersja schematu: ${String(v)} (wymagane X.Y.Z)`);
  return [Number(m[1]), Number(m[2]), Number(m[3])];
}

function cmp(a: [number, number, number], b: [number, number, number]): number {
  return a[0] - b[0] || a[1] - b[1] || a[2] - b[2];
}

function jsonType(schema: z.ZodObject, key: string): unknown {
  const props = (z.toJSONSchema(schema) as { properties?: Record<string, { type?: unknown }> }).properties;
  return props?.[key]?.type;
}

function assertMinorCompatible(type: string, oldS: z.ZodObject, newS: z.ZodObject): void {
  const oldShape = oldS.shape as Record<string, z.ZodType>;
  const newShape = newS.shape as Record<string, z.ZodType>;
  for (const [k, oldField] of Object.entries(oldShape)) {
    const nf = newShape[k];
    if (!nf) throw new Error(`${type}: zmiana MINOR usuwa pole "${k}"`);
    if (jsonType(oldS, k) !== jsonType(newS, k)) throw new Error(`${type}: zmiana MINOR zmienia typ pola "${k}"`);
    if (oldField.isOptional() !== nf.isOptional()) {
      throw new Error(`${type}: zmiana MINOR zmienia opcjonalnosc pola "${k}"`);
    }
  }
  for (const [k, nf] of Object.entries(newShape)) {
    if (!(k in oldShape) && !nf.isOptional()) {
      throw new Error(`${type}: zmiana MINOR dodaje wymagane pole "${k}" (dozwolone tylko opcjonalne)`);
    }
  }
}

export class SchemaRegistry {
  private readonly entries = new Map<string, SchemaEntry[]>();

  register(entry: SchemaEntry): void {
    const ver = parseVersion(entry.version);
    const list = this.entries.get(entry.type) ?? [];
    if (list.some((e) => e.version === entry.version)) {
      throw new Error(`${entry.type}@${entry.version} jest juz zarejestrowany`);
    }
    const prev = list
      .filter((e) => parseVersion(e.version)[0] === ver[0] && cmp(parseVersion(e.version), ver) < 0)
      .sort((a, b) => cmp(parseVersion(b.version), parseVersion(a.version)))[0];
    if (prev) assertMinorCompatible(entry.type, prev.schema, entry.schema);
    this.entries.set(entry.type, [...list, entry]);
  }

  get(type: string, version: string): z.ZodObject | undefined {
    return this.entries.get(type)?.find((e) => e.version === version)?.schema;
  }

  latest(type: string): { version: string; schema: z.ZodObject } {
    const list = this.entries.get(type);
    if (!list || list.length === 0) throw new Error(`Nieznany typ zdarzenia: ${type}`);
    const best = [...list].sort((a, b) => cmp(parseVersion(b.version), parseVersion(a.version)))[0]!;
    return { version: best.version, schema: best.schema };
  }
}
