import { describe, expect, it } from 'vitest';
import { AI_FOOTER_TEXT } from '../../src/templates/ai-label.js';
import { AI_ACT_MARK, LetterGenerator, renderLetterText } from '../../src/letters/index.js';
import { AGENT, OWNER, STEPS, makeService } from '../documents/fixtures.js';
import { MemBlobs, sha256 } from '../documents/sign-fixtures.js';

const base = (template: string, author: { kind: 'human' | 'agent'; id: string } = { kind: 'human', id: OWNER }) => ({
  actor: { personId: OWNER, role: 'owner' }, template, vars: { adresat: 'Jan Kowalski', sprawa: 'Reklamacja' },
  title: 'Odpowiedz na reklamacje', docType: 'LET', orgUnitId: null, retentionClass: 'ret-5y', steps: STEPS, author, correlationId: 'c',
});

function setup() {
  const f = makeService();
  const blobs = new MemBlobs();
  const gen = new LetterGenerator({ svc: f.svc, blobs, clock: { now: () => new Date('2026-12-01T10:00:00Z'), nowMs: () => 0 } });
  return { ...f, blobs, gen };
}

describe('generator pism', () => {
  it('wypelnia placeholdery, a nieznane znikaja', () => {
    const t = renderLetterText('Szanowny {{adresat}}, ws. {{sprawa}}{{brak}}.', { adresat: 'Jan', sprawa: 'X' });
    expect(t.startsWith('Szanowny Jan, ws. X.')).toBe(true);
  });

  it('stopka AI jest zawsze obecna, takze gdy szablon jest edytowany bez niej', () => {
    const pusty = renderLetterText('', {});
    expect(pusty.endsWith(AI_FOOTER_TEXT)).toBe(true);
    const zEdycja = renderLetterText(`Tresc${AI_FOOTER_TEXT.trim()}`, {});
    expect(zEdycja.split(AI_FOOTER_TEXT.trim()).length - 1).toBe(1);
  });

  it('wartosc zmiennej nie moze wylaczyc stopki ani wstrzyknac placeholdera', () => {
    const t = renderLetterText('A {{x}}', { x: '{{adresat}}' });
    expect(t).toContain('{{adresat}}');
    expect(t.endsWith(AI_FOOTER_TEXT)).toBe(true);
  });

  it('PDF zawiera stopke i metadane z art. 50 AI Act oraz autora agenta', async () => {
    const { gen } = setup();
    const r = await gen.generate(base('Szanowny {{adresat}}', { kind: 'agent', id: AGENT }));
    if (!r.ok) throw new Error('generate failed');
    const raw = r.pdf.toString('latin1');
    expect(raw.startsWith('%PDF-')).toBe(true);
    expect(raw).toContain('wygenerowana przez system sztucznej inteligencji');
    expect(raw).toContain(AI_ACT_MARK.replace(/[()]/g, (c) => `\\${c}`));
    expect(raw).toContain(`agent AI ${AGENT}`);
    expect(raw).toContain('author-kind=agent');
  });

  it('zapisuje PDF w blobie pod skrotem i tworzy dokument z tym skrotem w wersji 1', async () => {
    const { gen, blobs, repo } = setup();
    const r = await gen.generate(base('Tresc'));
    if (!r.ok) throw new Error('generate failed');
    expect(r.sha256).toBe(sha256(r.pdf));
    expect(blobs.map.get(r.blobKey)).toEqual(r.pdf);
    const v = (await repo.listVersions(r.document.id))[0]!;
    expect(v.checksumSha256).toBe(r.sha256);
    expect(v.filePath).toBe(r.blobKey);
  });

  it('jest deterministyczny: te same dane daja ten sam skrot', async () => {
    const a = await setup().gen.generate(base('Tresc'));
    const b = await setup().gen.generate(base('Tresc'));
    expect(a.ok && b.ok && a.sha256 === b.sha256).toBe(true);
  });

  it('niepoprawne dane dokumentu nie zostawiaja bloba', async () => {
    const { gen, blobs } = setup();
    const r = await gen.generate({ ...base('Tresc'), actor: { personId: AGENT, role: 'owner' } });
    expect(r.ok).toBe(false);
    expect(blobs.map.size).toBe(0);
  });
});
