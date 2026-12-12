import { assertMode, defaultMode, type ConnectorDirection, type ConnectorMode, type ModeGates } from './mode.js';

export interface ConnectorSetting {
  connector: string;
  direction: ConnectorDirection;
  mode: ConnectorMode;
  changedBy: string | null;
  changedAt: Date | null;
  /** Kod techniczny (bez wolnego tekstu, wolny tekst = ryzyko PII). */
  reasonCode: string | null;
}

export interface ConnectorSettingChange {
  connector: string;
  direction: ConnectorDirection;
  mode: ConnectorMode;
  changedBy: string;
  reasonCode: string;
  at?: Date;
}

const REASON_CODE = /^[a-z0-9_]{1,64}$/;

/** Magazyn ustawien: odwzorowanie tabeli connector_settings (migracja 0040). Domyslnie draft/read. */
export interface ConnectorSettingsStore {
  get(connector: string, direction: ConnectorDirection): ConnectorSetting;
  set(change: ConnectorSettingChange): ConnectorSetting;
}

export class InMemoryConnectorSettings implements ConnectorSettingsStore {
  private readonly rows = new Map<string, ConnectorSetting>();
  constructor(private readonly gates: ModeGates = {}) {}

  get(connector: string, direction: ConnectorDirection): ConnectorSetting {
    return (
      this.rows.get(connector) ?? {
        connector,
        direction,
        mode: defaultMode(direction),
        changedBy: null,
        changedAt: null,
        reasonCode: null,
      }
    );
  }

  set(change: ConnectorSettingChange): ConnectorSetting {
    if (!REASON_CODE.test(change.reasonCode)) {
      throw new Error('reasonCode musi byc kodem technicznym [a-z0-9_]{1,64}');
    }
    assertMode(change.direction, change.mode, this.gates);
    const row: ConnectorSetting = {
      connector: change.connector,
      direction: change.direction,
      mode: change.mode,
      changedBy: change.changedBy,
      changedAt: change.at ?? null,
      reasonCode: change.reasonCode,
    };
    this.rows.set(change.connector, row);
    return row;
  }
}
