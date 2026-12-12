import { describe, expect, it } from 'vitest';
import { FakeClock } from '@acos/testing';
import { FakeAuditSink } from '../../src/safety/fake-audit-sink.js';
import { AI_FOOTER_TEXT } from '../../src/templates/ai-label.js';
import { applyAiLabeling, applyBrandTemplates } from '../../src/outbound/labeling.js';
import {
  BrandService, InMemoryBrandRepo, RepoBrandContextProvider, validateTemplateHtml,
} from '../../src/brand/index.js';

const ADMIN = '11111111-1111-4111-8111-111111111111';
const ADMIN2 = '22222222-2222-4222-8222-222222222222';
const adm = (id: string) => ({ personId: id, role: 'admin' as const });
const kit = { companyName: 'Firma <b>Sp.</b>', companyLine: 'NIP 123, ul. Testowa 1', contactEmail: 'k@firma.pl', primaryColor: '#112233' };

async function setup(withKit = true) {
  const repo = new InMemoryBrandRepo();
  const svc = new BrandService({ repo, audit: new FakeAuditSink(), clock: new FakeClock(new Date('2026-11-30T10:00:00Z')) });
  if (withKit) await svc.setBrandKit({ actor: adm(ADMIN), kit, correlationId: 'c' });
  return { repo, svc, provider: new RepoBrandContextProvider(repo) };
}

describe('applyBrandTemplates', () => {
  it('bez providera lub bez kitu payload bez zmian', async () => {
    const p = { body: 'x' };
    expect(await applyBrandTemplates(p, undefined)).toBe(p);
    const { provider } = await setup(false);
    expect(await applyBrandTemplates(p, provider)).toBe(p);
  });
  it('sklada papeterie, sygnature i stopke AI raz, z escapowaniem', async () => {
    const { provider } = await setup();
    const labeled = applyAiLabeling({ sender_name: 'Asystent <i>', sender_role: 'Agent', body: 'Linia <script>1\nLinia 2 {{ai_footer}}' }, { senderLabel: true });
    const out = await applyBrandTemplates(labeled, provider);
    const html = String(out['body_html']);
    expect(html).toContain('Firma &lt;b&gt;Sp.&lt;/b&gt;');
    expect(html).toContain('Linia &lt;script&gt;1<br>Linia 2');
    expect(html).not.toContain('<script');
    expect(html).toContain('Asystent &lt;i&gt; (AI)');
    expect(html.split('wygenerowana przez system sztucznej inteligencji').length - 1).toBe(1);
    expect(html).not.toContain('{{');
    expect(out['body']).toBe(labeled['body']);
    expect(String(out['body'])).toContain(AI_FOOTER_TEXT);
  });
  it('uzywa zatwierdzonego szablonu, pending ignoruje', async () => {
    const { provider, svc } = await setup();
    const html = '<div id="v2">{{body}}{{ai_footer}}</div>';
    const s = await svc.submitTemplate({ actor: adm(ADMIN), kind: 'letterhead', html, templateId: 'a0000000-0000-4000-8000-000000000001', correlationId: 'c' });
    if (!s.ok) throw new Error('submit');
    expect(String((await applyBrandTemplates({ body: 'b' }, provider))['body_html'])).not.toContain('id="v2"');
    await svc.decideTemplate({ actor: adm(ADMIN2), id: s.template.id, version: 1, approve: true, correlationId: 'c' });
    expect(String((await applyBrandTemplates({ body: 'b' }, provider))['body_html'])).toContain('id="v2"');
  });
  it('stopka AI dolaczana nawet gdy szablon w repo jej nie ma (obejscie guarda)', async () => {
    const { provider, repo } = await setup();
    await repo.insertTemplate({ id: 'x', kind: 'letterhead', version: 1, html: '<p>{{body}}</p>', status: 'approved', requestedBy: 'a', approvedBy: 'b', createdAt: new Date(), decidedAt: new Date() });
    const html = String((await applyBrandTemplates({ body: 'b' }, provider))['body_html']);
    expect(html).toContain('wygenerowana przez system sztucznej inteligencji');
  });
});

describe('guard szablonu: XSS', () => {
  const t = (h: string) => validateTemplateHtml('letterhead', `${h}{{ai_footer}}`).ok;
  it('odrzuca wektory', () => {
    for (const h of [
      '<svg onload=1>', '<math>', '<base href="https://x">', '<meta http-equiv="refresh" content="0">',
      '<a href="data:text/html,x">a</a>', '<a href="&#106;avascript:alert(1)">a</a>', '<a href="http://x.pl">a</a>',
      '<img srcset="https://a 1x" src="https://a">', '<a href="vbscript:x">a</a>',
    ]) expect(t(h), h).toBe(false);
  });
  it('akceptuje https, mailto, tel', () => {
    expect(t('<a href="https://x.pl">a</a><a href="mailto:a@b.pl">m</a><a href="tel:+48123">t</a>')).toBe(true);
  });
});
