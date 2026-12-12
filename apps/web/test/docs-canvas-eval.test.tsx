import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { ApiRequestError } from '../src/api/client.js';
import { DocumentDetail, DocumentList, KnowledgeResults } from '../src/documents/DocumentViews.js';
import { filterByStatus, versionDiffs, type DocumentListed } from '../src/documents/model.js';
import { CanvasStatusBanner } from '../src/canvas/CanvasEditor.js';
import { interpretCanvasError, lockRemainingSec, resolveConflict } from '../src/canvas/conflict.js';
import { CorrectionsPanel, PromptGatePanel } from '../src/eval/EvalPanels.js';
import { gateState, reasonCounts, type PromptChangeView } from '../src/eval/model.js';
import { visibleNav } from '../src/nav.js';

const doc: DocumentListed = { id: 'd1', number: 'UMW/2026/1', doc_type: 'UMW', title: 'Umowa A', classification: 'internal', status: 'draft', retention_class: 'R5', created_at: '2026-12-01' };
const apiErr = (status: number, body: Record<string, unknown>) =>
  new ApiRequestError({ code: 'X', message: 'Błąd', hint: 'Spróbuj', status }, body);

describe('dokumenty i wiedza (M5-T02)', () => {
  it('lista z linkiem, stanem pustym i filtrem statusu', () => {
    const html = renderToStaticMarkup(createElement(DocumentList, { documents: [doc] }));
    expect(html).toContain('/dokumenty/d1');
    expect(html).toContain('szkic');
    expect(renderToStaticMarkup(createElement(DocumentList, { documents: [doc], status: 'approved' }))).toContain('Brak dokumentów');
    expect(filterByStatus([doc], 'draft')).toHaveLength(1);
  });
  it('szczegoly: historia wersji z roznicami metadanych i kroki akceptacji', () => {
    const v = (n: number, sum: string, meta: Record<string, string>) => ({ id: `v${n}`, version_num: n, checksum_sha256: sum.padEnd(64, '0'), signed_by_person_id: null, created_by_actor: 'agent', created_at: 't', meta });
    const versions = [v(1, 'aaa', { title: 'A' }), v(2, 'bbb', { title: 'B' })];
    const diffs = versionDiffs(versions);
    expect(diffs[0]!.version.version_num).toBe(2);
    expect(diffs[0]!.changes.map((c) => c.field)).toEqual(['title', 'checksum_sha256']);
    const html = renderToStaticMarkup(
      createElement(DocumentDetail, { document: doc, versions, steps: [{ step_no: 1, required_role: 'Accountable', status: 'pending', decided_by_person_id: null }] }),
    );
    expect(html).toContain('v2');
    expect(html).toContain('A -&gt; B');
    expect(html).toContain('oczekuje');
    expect(renderToStaticMarkup(createElement(DocumentDetail, { document: null, versions: [], steps: [] }))).toContain('Nie ma takiego dokumentu');
  });
  it('wiedza: wyniki z oznaczeniem zaufania i sortowaniem', () => {
    const hits = [
      { chunk_id: 'b', article_id: 'a', title: 'Niski', snippet: 's', score: 0.1, trust: 'untrusted' as const },
      { chunk_id: 'a', article_id: 'a', title: 'Wysoki', snippet: 's', score: 0.9, trust: 'trusted' as const },
    ];
    const html = renderToStaticMarkup(createElement(KnowledgeResults, { query: 'x', hits }));
    expect(html.indexOf('Wysoki')).toBeLessThan(html.indexOf('Niski'));
    expect(html).toContain('niezaufane');
    expect(renderToStaticMarkup(createElement(KnowledgeResults, { query: 'x', hits: [] }))).toContain('Brak wyników');
  });
});

describe('canvas 409 i 423 (M4-T07)', () => {
  it('409 daje diff pol i aktualna wersje', () => {
    const o = interpretCanvasError(apiErr(409, { current_version: 3, diff: [{ field: 'a', current: 'x', attempted: 'y' }] }));
    expect(o).toEqual({ kind: 'conflict', currentVersion: 3, diff: [{ field: 'a', current: 'x', attempted: 'y' }] });
    const html = renderToStaticMarkup(createElement(CanvasStatusBanner, { outcome: o }));
    expect(html).toContain('data-status="409"');
    expect(html).toContain('<del>x</del>');
    expect(html).toContain('<ins>y</ins>');
  });
  it('423 pokazuje kto trzyma blokade', () => {
    const o = interpretCanvasError(apiErr(423, { locked_by: 'agent-7' }));
    expect(o).toEqual({ kind: 'locked', lockedBy: 'agent-7' });
    expect(renderToStaticMarkup(createElement(CanvasStatusBanner, { outcome: o }))).toContain('agent-7');
  });
  it('inne bledy i nie-API', () => {
    expect(interpretCanvasError(apiErr(500, {})).kind).toBe('error');
    expect(interpretCanvasError(new Error('boom'))).toEqual({ kind: 'error', message: 'boom' });
    expect(renderToStaticMarkup(createElement(CanvasStatusBanner, { outcome: undefined }))).toBe('');
  });
  it('rozwiazanie: domyslnie aktualna, jawnie moja zachowuje lokalna', () => {
    const diff = [
      { field: 'a', current: 'x', attempted: 'y' },
      { field: 'b', current: undefined, attempted: 'z' },
    ];
    expect(resolveConflict({ a: 'y', b: 'z' }, diff, {})).toEqual({ a: 'x' });
    expect(resolveConflict({ a: 'y', b: 'z' }, diff, { a: 'mine', b: 'mine' })).toEqual({ a: 'y', b: 'z' });
  });
  it('pozostaly czas blokady', () => {
    const now = new Date('2026-12-01T10:00:00Z');
    expect(lockRemainingSec('2026-12-01T10:01:30Z', now)).toBe(90);
    expect(lockRemainingSec('2026-12-01T09:00:00Z', now)).toBe(0);
    expect(lockRemainingSec(null, now)).toBe(0);
  });
});

describe('korekty i bramka promptow (M4-T07)', () => {
  const ch = (o: Partial<PromptChangeView>): PromptChangeView => ({ id: 'c1', prompt_id: 'p1', new_hash: 'h'.repeat(64), proposed_by: 'agent', status: 'proposed', regression_passed: null, approved_by: null, ...o });
  it('aktywacja tylko po regresji i zatwierdzeniu czlowieka', () => {
    expect(gateState(ch({})).canActivate).toBe(false);
    expect(gateState(ch({})).blockers).toHaveLength(2);
    expect(gateState(ch({ regression_passed: false, approved_by: 'u' })).blockers).toEqual(['Przebieg regresji nieudany']);
    expect(gateState(ch({ regression_passed: true })).canActivate).toBe(false);
    expect(gateState(ch({ regression_passed: true, approved_by: 'u' })).canActivate).toBe(true);
    expect(gateState(ch({ status: 'active' })).canActivate).toBe(false);
  });
  it('panel blokuje przycisk Aktywuj bez spelnionych warunkow', () => {
    const html = renderToStaticMarkup(createElement(PromptGatePanel, { changes: [ch({})] }));
    expect(html).toMatch(/<button[^>]*disabled[^>]*>Aktywuj/);
    expect(html).toContain('Brak przebiegu regresji');
    const ok = renderToStaticMarkup(createElement(PromptGatePanel, { changes: [ch({ regression_passed: true, approved_by: 'u' })] }));
    expect(ok).not.toMatch(/<button[^>]*disabled[^>]*>Aktywuj/);
  });
  it('korekty: liczniki powodow, tylko hashe', () => {
    const rows = [
      { id: '1', entity: 'draft:1', before_hash: 'a'.repeat(64), after_hash: 'b'.repeat(64), reason_code: 'tone', usable_for_eval: true },
      { id: '2', entity: 'draft:2', before_hash: 'c'.repeat(64), after_hash: 'd'.repeat(64), reason_code: 'tone', usable_for_eval: false },
    ];
    expect(reasonCounts(rows)).toEqual([{ reason: 'tone', count: 2 }]);
    const html = renderToStaticMarkup(createElement(CorrectionsPanel, { corrections: rows }));
    expect(html).toContain('ton: 2');
    expect(html).toContain('aaaaaaaaaa');
    expect(renderToStaticMarkup(createElement(CorrectionsPanel, { corrections: [] }))).toContain('Brak korekt');
  });
  it('nawigacja wg roli', () => {
    expect(visibleNav('viewer').some((i) => i.href === '/dokumenty')).toBe(true);
    expect(visibleNav('approver').some((i) => i.href === '/canvas')).toBe(true);
    expect(visibleNav('approver').some((i) => i.href === '/admin/eval')).toBe(false);
    expect(visibleNav('compliance').some((i) => i.href === '/admin/eval')).toBe(true);
  });
});
