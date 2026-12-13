import { ConnectorApiError, mapHttpError, ModeViolationError, assertMode, type ConnectorMode, type ModeGates } from '@acos/connector-sdk';
import type { DocumentLine, SalesDocumentInput, WriteContext } from './types.js';

export function requireExecuteContext(mode: ConnectorMode, ctx: WriteContext | undefined): void {
  if (mode === 'execute' && !(ctx?.decisionRef && ctx.decisionRef.trim().length > 0)) {
    throw new ModeViolationError('tryb execute wymaga decisionRef');
  }
}

export function checkMode(mode: ConnectorMode, gates: ModeGates): void {
  assertMode('out', mode, gates);
}

const KEY = /^[A-Za-z0-9_.:/-]{8,120}$/;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const DEC = /^\d+(\.\d{1,6})?$/;

export function validateDocument(d: SalesDocumentInput): void {
  const bad = (m: string): never => {
    throw new Error(`niepoprawny dokument: ${m}`);
  };
  if (!KEY.test(d.idempotencyKey)) bad('idempotencyKey (8-120 znakow [A-Za-z0-9_.:/-])');
  if (!d.partnerCode) bad('partnerCode');
  if (!DATE.test(d.date)) bad('date');
  if (d.dueDate !== undefined && !DATE.test(d.dueDate)) bad('dueDate');
  if (d.lines.length === 0) bad('brak pozycji');
  for (const l of d.lines) validateLine(l, bad);
}

function validateLine(l: DocumentLine, bad: (m: string) => never): void {
  if (!l.sku) bad('sku');
  if (!(l.quantity > 0) || !Number.isFinite(l.quantity)) bad('quantity');
  if (!DEC.test(l.unitPriceNet)) bad('unitPriceNet');
}

/** Odpowiedz niezgodna ze schematem to awaria uslugi (502), nie sukces. */
export function badResponse(service: string, cid: string, what: string): ConnectorApiError {
  return new ConnectorApiError(mapHttpError(service, 502, {}, cid, `${what}: odpowiedz niezgodna ze schematem`));
}

export function parseJson(body: string): unknown {
  try {
    return JSON.parse(body) as unknown;
  } catch {
    return null;
  }
}

/** Serializuje rownolegle wywolania z tym samym kluczem (jedno wykonanie, reszta dostaje ten sam wynik). */
export class InFlight {
  private readonly m = new Map<string, Promise<unknown>>();
  run<T>(key: string, fn: () => Promise<T>): Promise<T> {
    const ex = this.m.get(key) as Promise<T> | undefined;
    if (ex) return ex;
    const p = fn().finally(() => this.m.delete(key));
    this.m.set(key, p);
    return p;
  }
}

/** Magazyn wynikow po kluczu idempotencji (Optima nie ma natywnej idempotencji). Produkcyjnie: wstrzyknac trwaly. */
export interface IdempotencyStore {
  get(key: string): Promise<{ externalId: string; number?: string } | undefined>;
  put(key: string, value: { externalId: string; number?: string }): Promise<void>;
}

export class InMemoryIdempotencyStore implements IdempotencyStore {
  private readonly m = new Map<string, { externalId: string; number?: string }>();
  async get(key: string) {
    return this.m.get(key);
  }
  async put(key: string, value: { externalId: string; number?: string }) {
    this.m.set(key, value);
  }
}
