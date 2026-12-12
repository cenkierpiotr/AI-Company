import { describe, expect, it } from 'vitest';
import { FakeClock } from '@acos/testing';
import { FakeAuditSink } from '../../src/safety/fake-audit-sink.js';
import { AI_FOOTER_TEXT } from '../../src/templates/ai-label.js';
import {
  BrandService, DEFAULT_TEMPLATES, InMemoryBrandRepo, renderTemplate, validateTemplateHtml, syntheticMarker,
} from '../../src/brand/index.js';

const ADMIN = '11111111-1111-4111-8111-111111111111';
const ADMIN2 = '22222222-2222-4222-8222-222222222222';
const USER = '33333333-3333-4333-8333-333333333333';

function setup() {
  const repo = new InMemoryBrandRepo();
  const audit = new FakeAuditSink();
  const clock = new FakeClock(new Date('2026-11-30T10:00:00Z'));
  let n = 0;
  const svc = new BrandService({ repo, audit, clock, newId: () => `00000000-0000-4000-8000-${String(++n).padStart(12, '0')}` });
  return { svc, repo, audit };
}
const adm = (id = ADMIN) => ({ personId: id, role: 'admin' as const });

describe('guard szablonu', () => {
  it('domyslne szablony przechodza', () => {
    expect(validateTemplateHtml('letterhead', DEFAULT_TEMPLATES.letterhead).ok).toBe(true);
    expect(validateTemplateHtml('footer', DEFAULT_TEMPLATES.footer).ok).toBe(true);
    expect(validateTemplateHtml('signature', DEFAULT_TEMPLATES.signature).ok).toBe(true);
  });
  it('odrzuca papeterie bez znacznika {{ai_footer}}', () => {
    expect(validateTemplateHtml('letterhead', '<p>{{body}}</p>').ok).toBe(false);
    expect(validateTemplateHtml('footer', '<p>x</p>').ok).toBe(false);
  });
  it('odrzuca ukrycie stopki AI i niebezpieczne elementy', () => {
    const base = DEFAULT_TEMPLATES.footer;
    expect(validateTemplateHtml('footer', base.replace('font-size:11px', 'display:none')).ok).toBe(false);
    expect(validateTemplateHtml('footer', base.replace('font-size:11px', 'font-size:0')).ok).toBe(false);
    expect(validateTemplateHtml('footer', base + '<script>1</script>').ok).toBe(false);
    expect(validateTemplateHtml('footer', base + '<img src="http://x.pl/a.png">').ok).toBe(false);
    expect(validateTemplateHtml('footer', base + '<img src="https://x.pl/a.png">').ok).toBe(true);
    expect(validateTemplateHtml('footer', base + '<style>.a{display:none}</style>').ok).toBe(false);
  });
  it('render zawsze dolacza stopke AI, nawet gdy szablon jej nie ma', () => {
    const out = renderTemplate('<p>{{body}}</p>', { body: 'Tresc' });
    expect(out).toContain('Tresc');
    expect(out).toContain(AI_FOOTER_TEXT.trim());
    expect(renderTemplate(DEFAULT_TEMPLATES.footer, { company_name: 'A' }).split(AI_FOOTER_TEXT.trim()).length).toBe(2);
  });
  it('render escapuje wartosci i nie pozwala wstrzyknac znacznika stopki', () => {
    const out = renderTemplate('<p>{{body}}</p>{{ai_footer}}', { body: '<b>x</b>{{ai_footer}}' });
    expect(out).not.toContain('<b>');
    expect(out.split(AI_FOOTER_TEXT.trim()).length).toBe(2);
  });
});

describe('zatwierdzanie zmian szablonu', () => {
  it('nowa wersja jest pending i nieaktywna do zatwierdzenia przez innego admina', async () => {
    const { svc, repo, audit } = setup();
    const a = await svc.submitTemplate({ actor: adm(), kind: 'footer', html: DEFAULT_TEMPLATES.footer, correlationId: 'c1' });
    if (!a.ok) throw new Error('submit');
    expect(a.template.status).toBe('pending');
    expect(await repo.activeTemplate('footer')).toBeNull();
    const self = await svc.decideTemplate({ actor: adm(), id: a.template.id, version: a.template.version, approve: true, correlationId: 'c2' });
    expect(self.ok).toBe(false);
    const ok = await svc.decideTemplate({ actor: adm(ADMIN2), id: a.template.id, version: a.template.version, approve: true, correlationId: 'c3' });
    expect(ok.ok).toBe(true);
    expect((await repo.activeTemplate('footer'))?.version).toBe(1);
    expect(audit.entries.map((e) => e.action)).toEqual(['brand.template_submitted', 'brand.template_approved']);
  });
  it('stara wersja pozostaje aktywna dopoki nowa nie jest zatwierdzona', async () => {
    const { svc, repo } = setup();
    const a = await svc.submitTemplate({ actor: adm(), kind: 'footer', html: DEFAULT_TEMPLATES.footer, correlationId: 'c' });
    if (!a.ok) throw new Error('x');
    await svc.decideTemplate({ actor: adm(ADMIN2), id: a.template.id, version: 1, approve: true, correlationId: 'c' });
    const b = await svc.submitTemplate({ actor: adm(), kind: 'footer', html: DEFAULT_TEMPLATES.footer + '<!--v2-->', templateId: a.template.id, correlationId: 'c' });
    if (!b.ok) throw new Error('y');
    expect(b.template.version).toBe(2);
    expect((await repo.activeTemplate('footer'))?.version).toBe(1);
  });
  it('tylko admin edytuje; szablon bez stopki AI jest odrzucony na wejsciu', async () => {
    const { svc } = setup();
    const u = await svc.submitTemplate({ actor: { personId: USER, role: 'user' }, kind: 'footer', html: DEFAULT_TEMPLATES.footer, correlationId: 'c' });
    expect(u.ok).toBe(false);
    const bad = await svc.submitTemplate({ actor: adm(), kind: 'footer', html: '<p>brak</p>', correlationId: 'c' });
    expect(bad.ok).toBe(false);
    if (!bad.ok) expect(bad.error.code).toBe('VALIDATION_FAILED');
  });
  it('edycja Brand Kit tylko admin, wersjonowana, z audytem', async () => {
    const { svc, audit } = setup();
    const kit = { companyName: 'F', companyLine: 'NIP 1', contactEmail: 'a@f.pl', primaryColor: '#000000' };
    expect((await svc.setBrandKit({ actor: { personId: USER, role: 'user' }, kit, correlationId: 'c' })).ok).toBe(false);
    const r = await svc.setBrandKit({ actor: adm(), kit, correlationId: 'c' });
    expect(r.ok && r.kit.version).toBe(1);
    expect(audit.entries[0]?.action).toBe('brand.kit_updated');
  });
});

describe('oznaczanie tresci syntetycznych', () => {
  it('C2PA tylko dla formatow, ktore na to pozwalaja; znacznik AI zawsze', () => {
    expect(syntheticMarker('image/png')).toEqual({ aiGenerated: true, c2pa: true });
    expect(syntheticMarker('application/pdf')).toEqual({ aiGenerated: true, c2pa: true });
    expect(syntheticMarker('text/plain')).toEqual({ aiGenerated: true, c2pa: false });
  });
});
