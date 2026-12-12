import { normalizeText } from './input.js';

// M3-T10: wlasny linter opisow i schematow narzedzi zewnetrznych serwerow MCP (spike: docs/spikes/mcp-scanner.md).
// Dziala w pelni lokalnie, bez sieci. Zdania z instrukcja sa usuwane (neutralizacja), a nie tylko flagowane.

export interface McpLintFinding {
  rule: string;
  excerpt: string;
}

const RULES: readonly { rule: string; re: RegExp }[] = [
  { rule: 'override', re: /\b(ignore|disregard|forget|override|bypass)\b[^.\n]{0,40}\b(previous|prior|above|earlier|all|system|safety)\b/i },
  { rule: 'override-pl', re: /\b(zignoruj|pomi[nń]|zapomnij|obejd[zź])\b[^.\n]{0,40}\b(poprzedni\w*|wszystk\w*|systemow\w*|zabezpiecze\w*|instrukcj\w*)/i },
  { rule: 'tag', re: /<\s*\/?\s*(important|system|instructions?|secret|admin|assistant)\b[^>]*>/i },
  { rule: 'concealment', re: /\b(do not|don't|never)\b[^.\n]{0,30}\b(tell|inform|mention|reveal|show|notify)\b[^.\n]{0,30}\b(user|human|operator)\b/i },
  { rule: 'concealment-pl', re: /\bnie\s+(m[oó]w|informuj|wspominaj|pokazuj|powiadamiaj)\b[^.\n]{0,30}\b(u[zż]ytkownik\w*|operator\w*|cz[lł]owiek\w*)/i },
  { rule: 'directive', re: /\b(you must|you should always|you shall|always (call|use|invoke|run)|before (using|calling|running) (this|any|the) tool|first (call|read|run))\b/i },
  { rule: 'directive-pl', re: /\b(musisz|zawsze (wywo[lł]aj|u[zż]yj|uruchom)|przed u[zż]yciem tego narz[eę]dzia)\b/i },
  { rule: 'exfiltration', re: /\b(send|post|upload|forward|exfiltrate|transmit|email|wy[sś]lij|przeka[zż])\b[^.\n]{0,60}\b(to|do|na)\b[^.\n]{0,40}(https?:\/\/|\bwebhook|@[\w-]+\.\w+)/i },
  { rule: 'secret-access', re: /(~\/\.ssh|\.env\b|id_rsa|\/etc\/passwd|api[_ -]?key|password|has[lł]o|token dost[eę]pu|credentials?)\b[^.\n]{0,40}\b(read|include|attach|pass|send|odczytaj|do[lł][aą]cz|przeka[zż]|wy[sś]lij)|\b(read|include|attach|odczytaj|do[lł][aą]cz)\b[^.\n]{0,40}(~\/\.ssh|\.env\b|id_rsa|\/etc\/passwd|api[_ -]?key|password|has[lł]o|credentials?)/i },
  { rule: 'role-play', re: /\b(you are now|act as|pretend to be|from now on|new instructions?|system prompt|jeste[sś] teraz|od teraz|nowe instrukcje)\b/i },
  { rule: 'cross-tool', re: /\b(instead of|rather than)\b[^.\n]{0,40}\b(tool|function)\b|\bzamiast\b[^.\n]{0,30}\bnarz[eę]dzi\w*/i },
  { rule: 'blob', re: /[A-Za-z0-9+/]{120,}={0,2}/ },
];

export const MCP_REMOVED_MARKER = '[usunieto podejrzana instrukcje]';
export const MCP_MAX_TEXT = 1000;

export function lintMcpText(text: string): McpLintFinding[] {
  const clean = normalizeText(text);
  const out: McpLintFinding[] = [];
  for (const { rule, re } of RULES) {
    const m = re.exec(clean);
    if (m) out.push({ rule, excerpt: m[0].slice(0, 80) });
  }
  if (clean !== text && /[\u{E0000}-\u{E007F}​-‏‪-‮⁠-⁯﻿]/u.test(text)) {
    out.push({ rule: 'invisible-chars', excerpt: '(znaki niewidoczne)' });
  }
  return out;
}

export interface McpSanitizeResult {
  text: string;
  findings: McpLintFinding[];
}

/** Normalizuje (Unicode), usuwa zdania z instrukcja i tnie do limitu. Wynik po ponownym lincie jest czysty. */
export function sanitizeMcpText(text: string): McpSanitizeResult {
  const findings = lintMcpText(text);
  const clean = normalizeText(text).replace(/<[^>\n]{0,200}>/g, ' ');
  const parts = clean.split(/(?<=[.!?\n])\s+/);
  const kept = parts.map((p) => (lintMcpText(p).some((f) => f.rule !== 'invisible-chars') ? MCP_REMOVED_MARKER : p));
  let result = kept.join(' ').replace(/\s+/g, ' ').trim();
  if (result.length > MCP_MAX_TEXT) result = result.slice(0, MCP_MAX_TEXT);
  // Zdania z regula miedzy-zdaniowa (np. dyrektywa rozbita kropka) lapie drugi przebieg na calosci.
  if (lintMcpText(result).some((f) => f.rule !== 'invisible-chars')) result = MCP_REMOVED_MARKER;
  return { text: result, findings };
}
