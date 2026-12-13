import { createHash } from 'node:crypto';
import { assertMode, isConnectorEnabled, type Connector } from '@acos/connector-sdk';
import { parseCamt053 } from './camt053.js';
import { parseElixir0, type ElixirOptions } from './elixir.js';
import { matchEntries, type MatchProposal, type OpenReceivable } from './match.js';
import { parseMt940 } from './mt940.js';
import { StatementParseError, type BankStatement, type StatementEntry } from './types.js';

export * from './types.js';
export * from './match.js';
export * from './ais.js';
export { parseMt940, parseMt940All, parse86 } from './mt940.js';
export { parseCamt053, parseCamt053All } from './camt053.js';
export { parseElixir0, type ElixirOptions } from './elixir.js';
export { connectorManifest, API_VERSION } from './manifest.js';

export type StatementFormat = BankStatement['format'];

export function detectFormat(content: string): StatementFormat {
  const head = content.trimStart().slice(0, 4000);
  if (head.startsWith('<') && /BkToCstmrStmt/.test(content)) return 'camt053';
  if (/^(\{1:|:20:)/m.test(head) || /^:25:/m.test(head)) return 'mt940';
  if (/^\d{3},\d{8},\d+,/.test(head)) return 'elixir0';
  throw new StatementParseError('nierozpoznany format wyciagu');
}

/** Magazyn juz zaimportowanych kluczy (w produkcji tabela w Postgresie; tu interfejs). */
export interface SeenStore {
  has(key: string): Promise<boolean>;
  add(keys: string[]): Promise<void>;
}
export class MemorySeenStore implements SeenStore {
  private readonly s = new Set<string>();
  async has(k: string): Promise<boolean> {
    return this.s.has(k);
  }
  async add(keys: string[]): Promise<void> {
    keys.forEach((k) => this.s.add(k));
  }
}

export interface ImportResult {
  statement: BankStatement;
  /** Tylko nowe pozycje (bez zdublowanych przy ponownym imporcie tego samego pliku). */
  fresh: StatementEntry[];
  duplicates: number;
  proposals: MatchProposal[];
}

export interface BankStatementsOptions {
  env?: Record<string, string | undefined>;
  seen?: SeenStore;
  elixir?: ElixirOptions;
}

export interface BankStatementsPort {
  importStatement(content: string, open?: OpenReceivable[]): Promise<ImportResult>;
}

/** Konektor `in`, tryb `read`: parsuje pliki wyciagow i proponuje dopasowania (bez ksiegowania). Brak ruchu sieciowego. */
export class BankStatementsConnector implements Connector, BankStatementsPort {
  readonly name = 'bank-statements';
  readonly direction = 'in' as const;
  readonly mode = 'read' as const;
  constructor(private readonly o: BankStatementsOptions = {}) {
    assertMode(this.direction, this.mode);
  }

  parse(content: string, format: StatementFormat = detectFormat(content)): BankStatement {
    if (!isConnectorEnabled({ flag: 'ACOS_BANK_STATEMENTS_ENABLED' }, this.o.env ?? process.env)) {
      throw new Error('konektor bank-statements wylaczony (ACOS_BANK_STATEMENTS_ENABLED != 1)');
    }
    if (format === 'mt940') return parseMt940(content);
    if (format === 'camt053') return parseCamt053(content);
    if (!this.o.elixir) throw new StatementParseError('Elixir-0 wymaga opcji elixir.ownAccount');
    return parseElixir0(content, this.o.elixir);
  }

  async importStatement(content: string, open: OpenReceivable[] = []): Promise<ImportResult> {
    const statement = this.parse(content);
    const seen = this.o.seen ?? new MemorySeenStore();
    const fresh: StatementEntry[] = [];
    for (const e of statement.entries) if (!(await seen.has(e.dedupKey))) fresh.push(e);
    await seen.add(fresh.map((e) => e.dedupKey));
    const proposals = matchEntries(fresh, open);
    // entryIndex wzgledem listy "fresh"
    return { statement, fresh, duplicates: statement.entries.length - fresh.length, proposals };
  }
}

/** Atrapa: zwraca gotowy wyciag, bez parsowania i bez flagi. */
export class FakeBankStatementsConnector implements Connector, BankStatementsPort {
  readonly name = 'bank-statements';
  readonly direction = 'in' as const;
  readonly mode = 'read' as const;
  private readonly seen = new Set<string>();
  constructor(private readonly statement: BankStatement) {}
  async importStatement(_content: string, open: OpenReceivable[] = []): Promise<ImportResult> {
    const fresh = this.statement.entries.filter((e) => !this.seen.has(e.dedupKey));
    fresh.forEach((e) => this.seen.add(e.dedupKey));
    return { statement: this.statement, fresh, duplicates: this.statement.entries.length - fresh.length, proposals: matchEntries(fresh, open) };
  }
}

export const contentHash = (c: string): string => createHash('sha256').update(c).digest('hex');
