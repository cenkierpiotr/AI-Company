import { describe, expect, it } from 'vitest';
import { McpToolRegistry } from '../src/index.js';
import { createDomainTools, type DomainReader } from '../src/domain-tools.js';
import { FP_A, client, setup } from './helpers.js';

const ACL = [{ subjectType: 'team' as const, subjectId: 't1', permission: 'read' as const }];

describe('domain tools (odczyt)', () => {
  it('narzedzia sa readOnly i da sie je opublikowac', () => {
    const reg = new McpToolRegistry();
    for (const t of createDomainTools({ env: {}, metaAcl: ACL })) {
      expect(t.readOnly).toBe(true);
      reg.publish(t);
    }
    expect(reg.list().map((t) => t.name)).toEqual(['domain_list_modules', 'domain_query']);
  });

  it('domain_list_modules pokazuje flagi, aliasy i stan', async () => {
    const [list] = createDomainTools({ env: { CRM_ENABLED: '1', AUDIT_ENABLED: '1' }, metaAcl: ACL });
    const rows = (await list!.handler({}, { clientId: 'c' })).map((r) => r.text);
    expect(rows.find((r) => r.startsWith('modul crm:'))).toContain('wlaczony');
    expect(rows.find((r) => r.startsWith('modul legal:'))).toContain('wylaczony');
    expect(rows.find((r) => r.startsWith('modul internal-audit:'))).toMatch(/AUDIT_ENABLED.*wlaczony/);
  });

  it('domain_query: wylaczony modul, brak czytnika i odczyt z limitem', async () => {
    const reader: DomainReader = { query: async () => Array.from({ length: 80 }, (_, i) => ({ text: `kontakt ${i}`, acl: ACL })) };
    const off = createDomainTools({ env: {}, readers: { crm: reader }, metaAcl: ACL })[1]!;
    expect((await off.handler({ module: 'crm' }, { clientId: 'c' }))[0]?.text).toContain('wylaczony');
    const noReader = createDomainTools({ env: { LEGAL_ENABLED: '1' }, metaAcl: ACL })[1]!;
    expect((await noReader.handler({ module: 'legal' }, { clientId: 'c' }))[0]?.text).toContain('nie udostepnia');
    const on = createDomainTools({ env: { CRM_ENABLED: '1' }, readers: { crm: reader }, metaAcl: ACL })[1]!;
    expect(await on.handler({ module: 'crm', limit: 5 }, { clientId: 'c' })).toHaveLength(5);
  });

  it('przez brame: nieznany modul odrzucony schematem, wynik filtrowany ACL', async () => {
    const reader: DomainReader = { query: async () => [{ text: 'jawny', acl: ACL }, { text: 'tajny', acl: [{ subjectType: 'team', subjectId: 'inny', permission: 'read' }] }] };
    const tools = createDomainTools({ env: { CRM_ENABLED: '1' }, readers: { crm: reader }, metaAcl: ACL });
    const s = setup(undefined, [client({ allowedTools: new Set(['domain_query']), rateLimitPerMin: 100 })]);
    for (const t of tools) s.registry.publish(t);
    const bad = await s.gw.call(FP_A, 'domain_query', { module: 'nie-ma' }, 'cid');
    expect(bad.ok).toBe(false);
    const ok = await s.gw.call(FP_A, 'domain_query', { module: 'crm' }, 'cid');
    expect(ok).toEqual({ ok: true, items: ['jawny'], dropped: 1 });
  });
});
