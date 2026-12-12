import { createHash } from 'node:crypto';
import { createError, intentSubject } from '@acos/contracts';
import type { ActionableError, TaintLevel } from '@acos/contracts';
import { sanitizeMcpText, type McpLintFinding } from '@acos/guardrails';
import type { InboxSink } from '../policy/engine.js';

// M3-T10: straznik klienta zewnetrznych serwerow MCP (review:S9). Nazwy narzedzi cudzego serwera to
// dane niezaufane: definicje sa sanityzowane, hash przypiety (TOFU), zmiana blokuje uzycie do decyzji admina,
// a wyniki narzedzi zawsze dostaja taint untrusted.

export interface ExternalToolDefinition {
  name: string;
  description?: string;
  inputSchema?: unknown;
}

export interface McpPin {
  serverId: string;
  toolName: string;
  definitionHash: string;
  pendingHash: string | null;
  status: 'pinned' | 'blocked';
}

export interface McpPinStore {
  get(serverId: string, toolName: string): Promise<McpPin | null>;
  put(pin: McpPin): Promise<void>;
}

export class InMemoryMcpPinStore implements McpPinStore {
  readonly pins = new Map<string, McpPin>();
  async get(serverId: string, toolName: string): Promise<McpPin | null> {
    return this.pins.get(`${serverId}\u0000${toolName}`) ?? null;
  }
  async put(pin: McpPin): Promise<void> {
    this.pins.set(`${pin.serverId}\u0000${pin.toolName}`, { ...pin });
  }
}

export interface SanitizedTool {
  name: string;
  description: string;
  inputSchema: unknown;
  findings: McpLintFinding[];
}

export type GuardToolResult =
  | { ok: true; tool: SanitizedTool; pinned: 'new' | 'unchanged' }
  | { ok: false; error: ActionableError };

export interface TaintedResult<T> {
  taint: TaintLevel;
  source: string;
  content: T;
}

export interface McpClientGuardOptions {
  /** Krotka lista dozwolonych serwerow z konfiguracji. Serwer spoza listy jest odrzucany. */
  allowedServers: readonly string[];
  store: McpPinStore;
  inbox: InboxSink;
  agentId: string;
  correlationId?: () => string;
}

const GUARD_VERSION = 1;

function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  if (value && typeof value === 'object') {
    const o = value as Record<string, unknown>;
    return `{${Object.keys(o)
      .sort()
      .map((k) => `${JSON.stringify(k)}:${canonical(o[k])}`)
      .join(',')}}`;
  }
  return JSON.stringify(value) ?? 'null';
}

/** Hash SUROWEJ definicji (przed sanityzacja), zeby wykryc kazda zmiane, takze kosmetyczna. */
export function hashToolDefinition(def: ExternalToolDefinition): string {
  return createHash('sha256').update(`v${GUARD_VERSION}:${canonical(def)}`, 'utf8').digest('hex');
}

function sanitizeSchema(value: unknown, findings: McpLintFinding[]): unknown {
  if (typeof value === 'string') {
    const r = sanitizeMcpText(value);
    findings.push(...r.findings);
    return r.text;
  }
  if (Array.isArray(value)) return value.map((v) => sanitizeSchema(v, findings));
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) out[k] = sanitizeSchema(v, findings);
    return out;
  }
  return value;
}

export function sanitizeToolDefinition(def: ExternalToolDefinition): SanitizedTool {
  const findings: McpLintFinding[] = [];
  const d = sanitizeMcpText(def.description ?? '');
  findings.push(...d.findings);
  const inputSchema = sanitizeSchema(def.inputSchema ?? {}, findings);
  return { name: def.name, description: d.text, inputSchema, findings };
}

export class McpClientGuard {
  constructor(private readonly opts: McpClientGuardOptions) {}

  private err(message: string): ActionableError {
    return createError({
      code: 'GUARDRAIL_BLOCKED',
      message,
      correlation_id: this.opts.correlationId?.() ?? 'mcp-client-guard',
    });
  }

  /** Sprawdza serwer, hash i sanityzuje definicje. Zmiana hasha blokuje narzedzie i tworzy pozycje inboxu (raz). */
  async guardTool(serverId: string, def: ExternalToolDefinition): Promise<GuardToolResult> {
    if (!this.opts.allowedServers.includes(serverId)) {
      return { ok: false, error: this.err(`Serwer MCP "${serverId}" nie jest na liście dozwolonych.`) };
    }
    const hash = hashToolDefinition(def);
    const pin = await this.opts.store.get(serverId, def.name);
    if (!pin) {
      await this.opts.store.put({ serverId, toolName: def.name, definitionHash: hash, pendingHash: null, status: 'pinned' });
      return { ok: true, tool: sanitizeToolDefinition(def), pinned: 'new' };
    }
    if (pin.status === 'blocked') {
      // Kolejna zmiana w trakcie blokady aktualizuje oczekujacy hash; pozycja inboxu juz istnieje.
      if (pin.pendingHash !== hash) await this.opts.store.put({ ...pin, pendingHash: hash });
      return { ok: false, error: this.blocked(serverId, def.name) };
    }
    if (pin.definitionHash !== hash) {
      await this.opts.store.put({ ...pin, status: 'blocked', pendingHash: hash });
      await this.opts.inbox.enqueue({
        intentId: crypto.randomUUID(),
        agentId: this.opts.agentId,
        type: intentSubject('mcp', 'pin_changed'),
        requiresContentPreview: true,
        payload: { server_id: serverId, tool_name: def.name, previous_hash: pin.definitionHash, new_hash: hash },
        taint: 'untrusted',
      });
      return { ok: false, error: this.blocked(serverId, def.name) };
    }
    return { ok: true, tool: sanitizeToolDefinition(def), pinned: 'unchanged' };
  }

  private blocked(serverId: string, toolName: string): ActionableError {
    return this.err(
      `Definicja narzędzia "${toolName}" serwera "${serverId}" zmieniła się po przypięciu. Użycie zablokowane do decyzji administratora.`
    );
  }

  /** Decyzja admina: zatwierdzenie przypina nowy hash i odblokowuje, odrzucenie zostawia blokade. */
  async decide(serverId: string, toolName: string, approve: boolean): Promise<boolean> {
    const pin = await this.opts.store.get(serverId, toolName);
    if (!pin || pin.status !== 'blocked' || !pin.pendingHash) return false;
    if (!approve) return true;
    await this.opts.store.put({ ...pin, definitionHash: pin.pendingHash, pendingHash: null, status: 'pinned' });
    return true;
  }

  /** Wynik narzedzia zewnetrznego jest zawsze untrusted, niezaleznie od serwera. */
  wrapResult<T>(serverId: string, content: T): TaintedResult<T> {
    return { taint: 'untrusted', source: `mcp:${serverId}`, content };
  }
}
