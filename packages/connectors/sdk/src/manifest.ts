import type { ConnectorMode } from './mode.js';

/** Opis konektora: kierunek, flaga, tryby, obslugiwane procesy, wersja API dostawcy. */
export interface ConnectorManifest {
  key: string;
  direction: 'in' | 'out' | 'both';
  /** Nazwa flagi srodowiskowej, np. ACOS_VIES_ENABLED (wlacza tylko wartosc "1"). */
  flag: string;
  modes: ConnectorMode[];
  /** Identyfikatory procesow z katalogu processes/, ktore konektor obsluguje. */
  processes: string[];
  apiVersion: string;
  /** Sciezka do docs/connectors/<nazwa>.md. */
  docs: string;
}

/** Flaga wlaczona wylacznie wartoscia "1". */
export function isConnectorEnabled(manifest: Pick<ConnectorManifest, 'flag'>, env: Record<string, string | undefined>): boolean {
  return env[manifest.flag] === '1';
}
