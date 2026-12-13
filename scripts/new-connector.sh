#!/usr/bin/env bash
# Generuje szkielet pakietu konektora wg wzorca packages/connectors/vies.
# Uzycie: scripts/new-connector.sh <nazwa> [in|out|both] [FLAGA_ENV]
# NIE uruchamia pnpm install (tylko tworzy pliki). Instalacje robi zadanie Z1.
set -euo pipefail

name="${1:-}"
dir="${2:-in}"
if [[ ! "$name" =~ ^[a-z][a-z0-9-]*$ ]]; then
  echo "Uzycie: $0 <nazwa-kebab-case> [in|out|both] [FLAGA_ENV]" >&2
  exit 2
fi
case "$dir" in in|out|both) ;; *) echo "Kierunek: in|out|both" >&2; exit 2 ;; esac

upper="$(echo "$name" | tr 'a-z-' 'A-Z_')"
flag="${3:-ACOS_${upper}_ENABLED}"
pascal="$(echo "$name" | sed -E 's/(^|-)([a-z0-9])/\U\2/g')"
root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
pkg="$root/packages/connectors/$name"

if [[ -e "$pkg" ]]; then
  echo "Pakiet juz istnieje: $pkg (nie nadpisuje)" >&2
  exit 1
fi
mkdir -p "$pkg/src" "$pkg/test/fixtures"

cat > "$pkg/package.json" <<JSON
{
  "name": "@acos/connector-$name",
  "version": "0.0.0",
  "private": true,
  "type": "module",
  "main": "./dist/index.js",
  "types": "./dist/index.d.ts",
  "exports": {
    ".": {
      "types": "./dist/index.d.ts",
      "default": "./dist/index.js"
    }
  },
  "scripts": {
    "build": "tsc -p tsconfig.build.json",
    "test": "vitest run"
  },
  "dependencies": {
    "@acos/connector-sdk": "workspace:*",
    "@acos/contracts": "workspace:*",
    "zod": "^4.6.7"
  }
}
JSON

cat > "$pkg/tsconfig.build.json" <<'JSON'
{
  "extends": "../../../tsconfig.base.json",
  "compilerOptions": { "rootDir": "src", "outDir": "dist", "composite": true },
  "include": ["src"]
}
JSON

cat > "$pkg/tsconfig.json" <<'JSON'
{
  "extends": "../../../tsconfig.base.json",
  "compilerOptions": { "rootDir": ".", "outDir": "dist", "composite": true },
  "include": ["src", "test"]
}
JSON

cat > "$pkg/src/index.ts" <<TS
// Szkielet konektora "$name". Status: szkielet (patrz docs/connectors/$name.md).
// Dokumentacja dostawcy: uzupelnij link i API_VERSION.
export const API_VERSION = 'TODO';
export const DOCS_URL = 'TODO';

export interface ${pascal}Port {
  readonly name: string;
}

/** Atrapa do testow i trybu draft. */
export class Fake${pascal}Connector implements ${pascal}Port {
  readonly name = '$name';
}

export { connectorManifest } from './manifest.js';
TS

cat > "$pkg/src/manifest.ts" <<TS
export const connectorManifest = {
  key: '$name',
  direction: '$dir' as const,
  flag: '$flag',
  modes: ['draft'] as const,
  processes: [] as string[],
  apiVersion: 'TODO',
  docs: 'docs/connectors/$name.md',
};
TS

cat > "$pkg/test/$name.contract.test.ts" <<TS
import { describe, expect, it } from 'vitest';
import { Fake${pascal}Connector, connectorManifest } from '../src/index.js';

describe('$name', () => {
  it('manifest ma flage wylaczona domyslnie i tryb draft', () => {
    expect(connectorManifest.flag).toBe('$flag');
    expect(connectorManifest.modes).toContain('draft');
  });
  it('atrapa ma nazwe konektora', () => {
    expect(new Fake${pascal}Connector().name).toBe('$name');
  });
});
TS

doc="$root/docs/connectors/$name.md"
if [[ ! -e "$doc" ]]; then
  cat > "$doc" <<MD
# $name

Status: zbudowany wg dokumentacji, niezweryfikowany na żywo
Kierunek: $dir
Flaga: $flag (włącza tylko \`1\`)
Tryby: draft (domyślny)

Szablon sekcji: docs/connectors/README.md. Źródła: docs/connectors/ZRODLA.md.

## Źródła
## Endpointy i uwierzytelnianie
## Limity i błędy
## Idempotencja
## Nieufna treść
## Mapowanie na port ACOS
## Fixture'y
## Uwagi dla Z1
## Wynik
MD
fi

echo "Utworzono: $pkg"
echo "Dalej: pnpm install (Z1) i ~/scripts/test-lock.sh pnpm --filter @acos/connector-$name build"
