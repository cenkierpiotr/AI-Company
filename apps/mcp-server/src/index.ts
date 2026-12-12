// M6-T04: serwer MCP dla klientow zewnetrznych (logika niezalezna od transportu; Streamable HTTP z mTLS lub
// tokenem krotkiego TTL to cienka warstwa nad `McpGateway.call`). Tylko narzedzia readOnly, deny by default,
// limit per klient, audyt kazdego wywolania, wynik filtrowany ACL i maskowany z PII, przypiete hashe opisow.
import { createError, type ActionableError, type AuditSink } from '@acos/contracts';
import { hashToolDefinition } from '@acos/core/mcp/client-guard';
import { isAllowed, type AclEntry, type AclSubject } from '@acos/core/acl/filter';
import type { CounterStore } from '@acos/core/safety/counter-store';
import { RegexPiiDetector, maskPii, sanitizeMcpText } from '@acos/guardrails';

export interface McpClient {
  id: string;
  name: string;
  certFingerprint: string;
  status: 'active' | 'suspended' | 'revoked';
  rateLimitPerMin: number;
  /** Narzedzia dozwolone dla klienta (deny by default: brak wpisu = brak dostepu). */
  allowedTools: ReadonlySet<string>;
  teamIds: string[];
  orgUnitIds: string[];
}

export interface McpClientStore {
  byFingerprint(fingerprint: string): Promise<McpClient | null>;
}

export class InMemoryMcpClientStore implements McpClientStore {
  constructor(private readonly clients: McpClient[]) {}
  async byFingerprint(fp: string) {
    return this.clients.find((c) => c.certFingerprint === fp) ?? null;
  }
}

/** Wiersz wyniku narzedzia razem z ACL zrodla; wiersz bez dostepu klienta jest odrzucany przed zwroceniem. */
export interface McpResultItem {
  text: string;
  acl: AclEntry[];
}

export interface McpToolDefinition {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
  /** Wymagane `true`: narzedzia zapisu nie sa publikowane na zewnatrz. */
  readOnly: boolean;
  /** Narzedzie sterujace (W6): wylacznie szkic + approval, bez efektu zewnetrznego; publikuje je tylko `publishDraft`. */
  draftOnly?: true;
  requiresApproval?: boolean;
  handler(args: Record<string, unknown>, ctx: { clientId: string }): Promise<McpResultItem[]>;
}

export type McpCallResult =
  | { ok: true; items: string[]; dropped: number }
  | { ok: false; error: ActionableError };

export type McpOutcome = 'ok' | 'denied' | 'rate_limited' | 'error';

export interface McpCallAuditSink {
  record(e: { clientId: string; toolName: string; outcome: McpOutcome }): Promise<void>;
}

export class McpPublishError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'McpPublishError';
  }
}

const defOf = (t: McpToolDefinition) => ({ name: t.name, description: t.description, inputSchema: t.inputSchema });

export class McpToolRegistry {
  private readonly tools = new Map<string, McpToolDefinition>();
  private readonly pins = new Map<string, string>();

  /** Publikacja przypina hash opisu (zatwierdzenie admina). Tylko readOnly. */
  publish(tool: McpToolDefinition): void {
    if (tool.readOnly !== true) throw new McpPublishError(`Narzedzie "${tool.name}" nie jest readOnly: nie mozna go opublikowac.`);
    this.tools.set(tool.name, tool);
    this.pins.set(tool.name, hashToolDefinition(defOf(tool)));
  }

  /**
   * W6: narzedzia sterujace dzialaja WYLACZNIE w trybie draft + approval. Rejestr przyjmuje je tylko z `draftOnly: true`
   * i `requiresApproval: true`; handler ma jedynie zlozyc szkic (wniosek do decyzji czlowieka), nigdy wykonac operacji.
   */
  publishDraft(tool: McpToolDefinition): void {
    if (tool.draftOnly !== true || tool.requiresApproval !== true || tool.readOnly !== false) {
      throw new McpPublishError(`Narzedzie "${tool.name}" musi miec draftOnly=true, requiresApproval=true, readOnly=false.`);
    }
    this.tools.set(tool.name, tool);
    this.pins.set(tool.name, hashToolDefinition(defOf(tool)));
  }

  /** Narzedzie z opisem zmienionym po publikacji (tool poisoning / rug pull) jest ukrywane i nieuzywalne. */
  get(name: string): McpToolDefinition | null {
    const t = this.tools.get(name);
    if (t === undefined) return null;
    return hashToolDefinition(defOf(t)) === this.pins.get(name) ? t : null;
  }

  list(): { name: string; description: string; inputSchema: Record<string, unknown> }[] {
    return [...this.tools.keys()].map((n) => this.get(n)).filter((t): t is McpToolDefinition => t !== null).map(defOf);
  }
}

export interface McpGatewayDeps {
  registry: McpToolRegistry;
  clients: McpClientStore;
  counters: CounterStore;
  audit: AuditSink;
  callAudit: McpCallAuditSink;
}

/** F-22: minimalny walidator podzbioru JSON Schema (type, required, properties, additionalProperties, enum, min/max, items). */
const SUPPORTED_SCHEMA_KEYS = new Set(['type', 'required', 'properties', 'additionalProperties', 'enum', 'minLength', 'maxLength', 'minimum', 'maximum', 'maxItems', 'items', '$schema', '$id', 'title', 'description', 'default', 'examples']);

/** F-36: fail-closed, schemat z nieobslugiwanym slowem kluczowym (pattern, oneOf, $ref, minItems...) odrzuca wywolanie. */
export function validateAgainstSchema(value: unknown, schema: Record<string, unknown>, path = '$', depth = 0): string | null {
  if (depth > 16) return `${path}: zbyt gleboki schemat`;
  for (const key of Object.keys(schema)) if (!SUPPORTED_SCHEMA_KEYS.has(key)) return `${path}: nieobslugiwane slowo schematu ${key}`;
  const ap = schema['additionalProperties'];
  if (ap !== undefined && typeof ap !== 'boolean') return `${path}: nieobslugiwane additionalProperties`;
  if (Array.isArray(schema['items'])) return `${path}: nieobslugiwane items jako tablica`;
  const type = schema['type'];
  const kind = value === null ? 'null' : Array.isArray(value) ? 'array' : Number.isInteger(value) ? 'integer' : typeof value;
  if (typeof type === 'string' || Array.isArray(type)) {
    const types = (Array.isArray(type) ? type : [type]) as string[];
    const ok = types.some((t) => t === kind || (t === 'number' && kind === 'integer'));
    if (!ok) return `${path}: oczekiwano ${types.join('|')}`;
  }
  const en = schema['enum'];
  if (Array.isArray(en) && !en.some((e) => JSON.stringify(e) === JSON.stringify(value))) return `${path}: wartosc spoza enum`;
  if (typeof value === 'string') {
    const min = schema['minLength'], max = schema['maxLength'];
    if (typeof min === 'number' && value.length < min) return `${path}: za krotki`;
    if (typeof max === 'number' && value.length > max) return `${path}: za dlugi`;
  }
  if (typeof value === 'number') {
    const min = schema['minimum'], max = schema['maximum'];
    if (typeof min === 'number' && value < min) return `${path}: ponizej minimum`;
    if (typeof max === 'number' && value > max) return `${path}: powyzej maksimum`;
  }
  if (Array.isArray(value)) {
    const mx = schema['maxItems'];
    if (typeof mx === 'number' && value.length > mx) return `${path}: za duzo elementow`;
    const items = schema['items'];
    if (items !== null && typeof items === 'object') {
      for (let i = 0; i < value.length; i++) {
        const e = validateAgainstSchema(value[i], items as Record<string, unknown>, `${path}[${i}]`, depth + 1);
        if (e !== null) return e;
      }
    }
  }
  if (kind === 'object') {
    const obj = value as Record<string, unknown>;
    const props = (schema['properties'] ?? {}) as Record<string, Record<string, unknown>>;
    const req = schema['required'];
    if (Array.isArray(req)) for (const k of req) if (typeof k === 'string' && !(k in obj)) return `${path}.${k}: wymagane`;
    for (const [k, v] of Object.entries(obj)) {
      const sub = Object.hasOwn(props, k) ? props[k] : undefined;
      if (sub !== undefined) {
        const e = validateAgainstSchema(v, sub, `${path}.${k}`, depth + 1);
        if (e !== null) return e;
      } else if (schema['additionalProperties'] === false) return `${path}.${k}: nieznane pole`;
    }
  }
  return null;
}

const detector = new RegexPiiDetector();
const WINDOW_MS = 60_000;

export class McpGateway {
  constructor(private readonly d: McpGatewayDeps) {}

  private async finish(client: McpClient | null, tool: string, outcome: McpOutcome, cid: string): Promise<void> {
    // Meta audytu to tylko pola z allowlisty; tresc zapytania i wyniku nigdy tu nie trafia.
    await this.d.audit.append({ actor: { kind: 'system', id: `mcp-client:${client?.name ?? 'unknown'}` }, action: 'mcp.call', meta: { tool_name: tool, result: outcome, correlation_id: cid } });
    if (client !== null) await this.d.callAudit.record({ clientId: client.id, toolName: tool, outcome });
  }

  /** Narzedzia widoczne dla klienta (deny by default: nieznany lub nieaktywny klient = pusta lista). */
  async listTools(fingerprint: string): Promise<{ name: string; description: string; inputSchema: Record<string, unknown> }[]> {
    const client = await this.d.clients.byFingerprint(fingerprint);
    if (client === null || client.status !== 'active') return [];
    return this.d.registry.list().filter((t) => client.allowedTools.has(t.name));
  }

  async call(fingerprint: string, toolName: string, args: Record<string, unknown>, correlationId: string): Promise<McpCallResult> {
    const client = await this.d.clients.byFingerprint(fingerprint);
    if (client === null || client.status !== 'active') {
      await this.finish(null, toolName, 'denied', correlationId);
      return { ok: false, error: createError({ code: 'FORBIDDEN', message: 'Nieznany lub nieaktywny klient MCP.', correlation_id: correlationId }) };
    }
    const tool = this.d.registry.get(toolName);
    if (tool === null || !client.allowedTools.has(toolName)) {
      await this.finish(client, toolName, 'denied', correlationId);
      return { ok: false, error: createError({ code: 'FORBIDDEN', message: `Narzedzie "${toolName}" jest niedostepne dla tego klienta.`, correlation_id: correlationId }) };
    }
    const n = await this.d.counters.increment(`mcp:${client.id}`, WINDOW_MS);
    if (n > client.rateLimitPerMin) {
      await this.finish(client, toolName, 'rate_limited', correlationId);
      return { ok: false, error: createError({ code: 'RATE_LIMITED', message: 'Przekroczono limit wywolan MCP na minute.', correlation_id: correlationId, retry_after_ms: WINDOW_MS }) };
    }
    const invalid = validateAgainstSchema(args, tool.inputSchema);
    if (invalid !== null) {
      await this.finish(client, toolName, 'error', correlationId);
      return { ok: false, error: createError({ code: 'VALIDATION_FAILED', message: 'Argumenty narzedzia niezgodne ze schematem.', correlation_id: correlationId }) };
    }
    try {
      const raw = await tool.handler(args, { clientId: client.id });
      const subject: AclSubject = { kind: 'agent', personId: client.id, teamIds: client.teamIds, orgUnitIds: client.orgUnitIds };
      const visible = raw.filter((it) => isAllowed(it.acl, subject, 'read'));
      const items = visible.map((it) => {
        const masked = maskPii(it.text, detector.detect(it.text));
        // Tresc wyniku to dane niezaufane: zdania z instrukcja (indirect injection) sa usuwane.
        return sanitizeMcpText(masked).text;
      });
      await this.finish(client, toolName, 'ok', correlationId);
      return { ok: true, items, dropped: raw.length - visible.length };
    } catch {
      await this.finish(client, toolName, 'error', correlationId);
      return { ok: false, error: createError({ code: 'INTERNAL', message: 'Blad narzedzia MCP.', correlation_id: correlationId }) };
    }
  }
}
export { createDomainTools, type DomainReader, type DomainToolsDeps } from './domain-tools.js';
export { createControlTools, publishControlTools, registerControlToolsIfEnabled, MCP_CONTROL_TOOLS_FLAG, type ControlToolsDeps } from './control-tools.js';
