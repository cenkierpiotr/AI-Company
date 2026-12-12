// Serializacja kanoniczna JSON (JCS, RFC 8785) dla wartości JSON-owych.
// Liczby wg ECMAScript (JSON.stringify), klucze sortowane po jednostkach UTF-16.
export function canonicalize(value: unknown): string {
  if (value === null) return 'null';
  switch (typeof value) {
    case 'boolean':
      return value ? 'true' : 'false';
    case 'number':
      if (!Number.isFinite(value)) throw new Error('Serializacja kanoniczna: liczba nieskończona lub NaN');
      return JSON.stringify(value === 0 ? 0 : value);
    case 'string':
      return JSON.stringify(value);
    case 'object': {
      if (Array.isArray(value)) return `[${value.map(canonicalize).join(',')}]`;
      const obj = value as Record<string, unknown>;
      const keys = Object.keys(obj).sort();
      return `{${keys.map((k) => `${JSON.stringify(k)}:${canonicalize(obj[k])}`).join(',')}}`;
    }
    default:
      throw new Error(`Serializacja kanoniczna: nieobsługiwany typ ${typeof value}`);
  }
}
