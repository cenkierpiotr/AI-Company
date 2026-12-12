// M1-T04: spojnosc ACL NATS (infra/nats/accounts.conf) z walidacja w core (checkPublishAllowed).
// Test statyczny: nie wymaga serwera NATS. Test na zywo: infra/nats/test/acl.int.test.sh.
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { checkPublishAllowed } from '@acos/contracts';
import { describe, expect, it } from 'vitest';

const CONF = readFileSync(resolve(import.meta.dirname, '../../../../infra/nats/accounts.conf'), 'utf8');

interface Perm { pubAllow: string[]; pubDeny: string[]; subAllow: string[] }
function roleBlock(role: string): string {
  const m = new RegExp(`# role: ${role}\\n([\\s\\S]*?)(?=\\n\\s*# role: |\\n# end-roles)`).exec(CONF);
  if (!m?.[1]) throw new Error(`brak bloku roli ${role} w accounts.conf`);
  return m[1];
}
const list = (block: string, key: string): string[] => {
  const m = new RegExp(`${key}\\s*:\\s*\\[([^\\]]*)\\]`).exec(block);
  return m?.[1] ? [...m[1].matchAll(/"([^"]+)"/g)].map((x) => x[1] as string) : [];
};
function perms(role: string): Perm {
  const b = roleBlock(role);
  const pub = /publish\s*:\s*\{([\s\S]*?)\}/.exec(b)?.[1] ?? '';
  const sub = /subscribe\s*:\s*\{([\s\S]*?)\}/.exec(b)?.[1] ?? '';
  return { pubAllow: list(pub, 'allow'), pubDeny: list(pub, 'deny'), subAllow: list(sub, 'allow') };
}
// Dopasowanie tematow NATS z dzikimi znakami (* jeden token, > reszta).
function matches(pattern: string, subject: string): boolean {
  const p = pattern.split('.');
  const s = subject.split('.');
  for (let i = 0; i < p.length; i++) {
    if (p[i] === '>') return s.length > i;
    if (i >= s.length) return false;
    if (p[i] !== '*' && p[i] !== s[i]) return false;
  }
  return p.length === s.length;
}
const allowed = (pm: Perm, subject: string) =>
  pm.pubAllow.some((a) => matches(a, subject)) && !pm.pubDeny.some((d) => matches(d, subject));

const SUBJECTS = [
  'intent.payments.create', 'intent.email.send', 'evt.task.step', 'evt.task.done', 'evt.approval.decided',
  'cmd.payments.create', 'cmd.email.send', 'audit', 'dlq.guardrails',
];

describe('accounts.conf: rola AGENT', () => {
  const pm = perms('AGENT');
  it('publikuje tylko intent.* i evt.task.step, zgodnie z checkPublishAllowed(agent)', () => {
    for (const s of SUBJECTS) {
      expect(allowed(pm, s), s).toBe(checkPublishAllowed('agent', s).ok);
    }
  });
  it('nie subskrybuje cmd.>, evt.> ani intent.>', () => {
    for (const s of ['cmd.payments.create', 'evt.task.done', 'intent.payments.create', 'audit']) {
      expect(pm.subAllow.some((a) => matches(a, s)), s).toBe(false);
    }
  });
  it('subskrybuje wlasne zadania task.<id> i skrzynke odpowiedzi', () => {
    expect(pm.subAllow.some((a) => matches(a, 'task.abc'))).toBe(true);
    expect(pm.subAllow.some((a) => matches(a, '_INBOX.x.y'))).toBe(true);
  });
});

describe('accounts.conf: rola POLICY', () => {
  const pm = perms('POLICY');
  it('publikuje cmd.>, nie intent.* ani audit', () => {
    expect(allowed(pm, 'cmd.payments.create')).toBe(true);
    expect(allowed(pm, 'intent.payments.create')).toBe(false);
    expect(allowed(pm, 'audit')).toBe(false);
  });
  it('subskrybuje intent.>', () => {
    expect(pm.subAllow.some((a) => matches(a, 'intent.payments.create'))).toBe(true);
  });
});

describe('accounts.conf: struktura', () => {
  it('definiuje konta CORE i AGENTS z eksportem i importem intent oraz evt.task.step', () => {
    expect(CONF).toMatch(/\bCORE\s*:\s*\{/);
    expect(CONF).toMatch(/\bAGENTS\s*:\s*\{/);
    expect(CONF).toMatch(/exports\s*:/);
    expect(CONF).toMatch(/imports\s*:/);
    expect(CONF).toMatch(/stream\s*:\s*\{[^}]*subject\s*:\s*"intent\.>"/);
    expect(CONF).toMatch(/subject\s*:\s*"evt\.task\.step"/);
  });
  it('uzywa nkeys z pliku generowanego, bez tokenu i bez sekretow w repo', () => {
    expect(CONF).toMatch(/include\s+"?nkeys\.conf"?/);
    expect(CONF).not.toMatch(/authorization\s*\{[^}]*token/);
    expect(CONF).not.toMatch(/\bS[UAN][A-Z2-7]{50,}/); // seed nkey
  });
});
