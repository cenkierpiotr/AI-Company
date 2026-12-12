// Wymóg kotwiczenia audytu w trybie produkcyjnym (ADR-0009, audyt compliance P1-9).
// Czysta logika bez I/O: łatwa do przetestowania, wołana z index.ts jednym wywołaniem.

export interface WormConfig {
  /** Katalog magazynu WORM; undefined = kotwiczenie wyłączone (tylko poza produkcją albo z jawnym wyjątkiem). */
  readonly dir: string | undefined;
  /** Ostrzeżenie do zalogowania (świadomy wyjątek albo tryb nieprodukcyjny bez katalogu). */
  readonly warning: string | undefined;
}

export class WormRequiredError extends Error {
  constructor() {
    super(
      'AUDIT_WORM_DIR jest wymagane w trybie produkcyjnym (NODE_ENV=production): bez kotwicy audytu administrator bazy może niepostrzeżenie przepisać dziennik. ' +
        'Ustaw AUDIT_WORM_DIR na katalog magazynu WORM (najlepiej na drugim hoście) albo, świadomie, ACOS_ALLOW_NO_WORM=1 (wyjątek zostanie zalogowany przy każdym starcie). Patrz docs/runbooks/audit-anchor.md.',
    );
    this.name = 'WormRequiredError';
  }
}

type Env = Readonly<Record<string, string | undefined>>;

/** Rozstrzyga konfigurację WORM z env. Rzuca WormRequiredError, gdy produkcja nie ma katalogu i nie ma jawnego wyjątku. */
export function resolveWormConfig(env: Env): WormConfig {
  const dir = env['AUDIT_WORM_DIR']?.trim() || undefined;
  if (dir) return { dir, warning: undefined };
  if (env['NODE_ENV'] !== 'production') {
    return { dir: undefined, warning: 'audit: kotwiczenie wyłączone (brak AUDIT_WORM_DIR, tryb nieprodukcyjny)' };
  }
  if (env['ACOS_ALLOW_NO_WORM'] === '1') {
    return { dir: undefined, warning: 'audit: UWAGA, produkcja bez AUDIT_WORM_DIR na mocy ACOS_ALLOW_NO_WORM=1; dziennik audytu nie ma zewnętrznej kotwicy' };
  }
  throw new WormRequiredError();
}
