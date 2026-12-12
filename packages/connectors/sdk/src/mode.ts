/** Kierunek i tryb konektora (plan M3, sekcja "Tryb draft/execute"). */
export type ConnectorDirection = 'in' | 'out';
export type ConnectorMode = 'read' | 'draft' | 'execute';

export interface ModeGates {
  /** Odpowiednik compliance_gates.execute_allowed (powstaje w M4-T01, tylko e-mail). */
  executeAllowed?: boolean;
}

export class ModeViolationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ModeViolationError';
  }
}

export function defaultMode(direction: ConnectorDirection): ConnectorMode {
  return direction === 'in' ? 'read' : 'draft';
}

/**
 * Egzekwuje pary direction/mode. W M3 `execute` jest zawsze zablokowane, chyba ze bramka
 * `execute_allowed` jest jawnie ustawiona (fail closed: brak flagi = odmowa).
 */
export function assertMode(direction: ConnectorDirection, mode: ConnectorMode, gates: ModeGates = {}): void {
  if (direction === 'in') {
    if (mode !== 'read') {
      throw new ModeViolationError(`konektor "in" dopuszcza wylacznie tryb read, podano ${mode}`);
    }
    return;
  }
  if (mode === 'read') {
    throw new ModeViolationError('konektor "out" nie ma trybu read (dozwolone: draft, execute)');
  }
  if (mode === 'execute' && gates.executeAllowed !== true) {
    throw new ModeViolationError('tryb execute zablokowany: brak bramki compliance_gates.execute_allowed=true');
  }
}

/** Interfejs konektora: modul procesu core za ConnectorHub (bez nowego kontenera). */
export interface Connector {
  readonly name: string;
  readonly direction: ConnectorDirection;
  /** Tryb pracy; dla `in` zawsze `read`. */
  readonly mode: ConnectorMode;
}
